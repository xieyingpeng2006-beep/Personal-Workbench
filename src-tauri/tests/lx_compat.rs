#![cfg(windows)]
use serde_json::{json, Value};
use workbench_tauri_lib::lx_source::{broker::Policy, protocol::Operation, supervisor::Supervisor};
const INIT: &str = "lx.send('inited',{status:true,sources:{tx:{name:'fixture',type:'music',actions:['musicUrl'],qualitys:['128k']}}});";
fn resolve() -> Operation {
    Operation::Resolve {
        catalog: "tx".into(),
        music_info: json!({"songmid":"fixture"}),
        quality: "128k".into(),
    }
}
async fn run(script: &str, op: Operation) -> Result<Value, String> {
    let raw = Supervisor::default()
        .execute_lx(
            env!("CARGO_BIN_EXE_workbench-tauri").into(),
            "test".into(),
            "fixture".into(),
            script.into(),
            Policy::new(vec![]).unwrap(),
            op,
        )
        .await?;
    serde_json::from_str(&raw).map_err(|_| "bad_json".into())
}
#[tokio::test]
async fn standard_lifecycle_and_explicit_search_extension() {
    let script = format!(
        "lx.on('request',async (r)=>r.source+':'+r.info.type+':'+r.info.musicInfo.songmid);{INIT}"
    );
    assert_eq!(run(&script, resolve()).await.unwrap(), "tx:128k:fixture");
    let search = Operation::Search {
        catalog: "tx".into(),
        query: "song".into(),
        cursor: None,
    };
    assert_eq!(
        run(&script, search.clone()).await.unwrap_err(),
        "unsupported_capability"
    );
    let extended=format!("{script}lx.wb.registerSearch(async r=>({{items:[{{id:r.query,title:'歌曲',artist:'作者',musicInfo:{{songmid:'id'}}}}],nextCursor:null}}));");
    let result = run(&extended, search).await.unwrap();
    assert_eq!(result["items"][0]["id"], "song");
    assert_eq!(
        run(&extended, Operation::Probe).await.unwrap()["extensions"],
        json!(["wb.search.v1"])
    );
}
#[tokio::test]
async fn async_initialization_timers_callbacks_and_cancellation() {
    let script=format!("setTimeout(()=>{{{INIT}}},10);lx.on('request',()=>new Promise(resolve=>{{let cancel=lx.request('https://127.0.0.1/',{{}},()=>resolve('late'));cancel();setTimeout(()=>lx.request('https://127.0.0.1/',{{}},err=>resolve(err.message)),20);}}));");
    assert_eq!(run(&script, resolve()).await.unwrap(), "domain_forbidden");
}
#[tokio::test]
async fn initialization_and_result_failures_are_sanitized() {
    for script in [
        "throw Error('private-data')".to_string(),
        INIT.to_string(),
        "lx.send('inited',{status:false});".into(),
    ] {
        assert_eq!(
            run(&script, Operation::Probe).await.unwrap_err(),
            "init_error"
        );
    }
    assert_eq!(
        run(&format!("{INIT}lx.on('request',()=>42);"), resolve())
            .await
            .unwrap_err(),
        "invalid_result"
    );
    assert_eq!(
        run(
            &format!("{INIT}lx.on('request',async()=>{{throw Error('private-data')}});"),
            resolve()
        )
        .await
        .unwrap_err(),
        "script_error"
    );
}
#[tokio::test]
async fn no_files_credentials_network_or_modules_and_bounded_helpers() {
    let script=format!("{INIT}lx.on('request',async()=>({{globals:[typeof require,typeof process,typeof fetch,typeof XMLHttpRequest,typeof std,typeof os,typeof __TAURI_INTERNALS__],md5:lx.utils.crypto.md5('abc'),text:lx.utils.buffer.bufToString(lx.utils.buffer.from('中文')),raw:lx.currentScriptInfo.rawScript.includes('currentScriptInfo')}}));");
    let r = run(&script, resolve()).await.unwrap();
    assert_eq!(r["globals"], json!(vec!["undefined"; 7]));
    assert_eq!(r["md5"], "900150983cd24fb0d6963f7d28e17f72");
    assert_eq!(r["text"], "中文");
    assert_eq!(r["raw"], true);
}
#[tokio::test]
async fn loop_pending_and_heap_faults_leave_parent_responsive() {
    for body in [
        "while(true){}",
        "await new Promise(()=>{})",
        "new Uint8Array(128*1024*1024)",
    ] {
        let pending = run(
            &format!("{INIT}lx.on('request',async()=>{{{body}}});"),
            resolve(),
        )
        .await;
        assert!(pending.is_err());
        assert_eq!(
            run(
                &format!("{INIT}lx.on('request',async()=> 'healthy');"),
                resolve()
            )
            .await
            .unwrap(),
            "healthy"
        );
    }
}
#[tokio::test]
async fn ninth_request_is_rejected_inside_worker() {
    let script=format!("{INIT}lx.on('request',async()=>{{try{{for(let i=0;i<9;i++)lx.request('https://127.0.0.1/',{{}},()=>{{}});}}catch(e){{return e.message}}}});");
    for _ in 0..20 {
        assert_eq!(run(&script, resolve()).await.unwrap(), "request_limit");
    }
}
#[tokio::test]
async fn synchronous_registration_can_be_cancelled_before_first_poll() {
    let s = Supervisor::default();
    let pending = s
        .start_lx(
            env!("CARGO_BIN_EXE_workbench-tauri").into(),
            "owner".into(),
            "source".into(),
            "while(true){}".into(),
            Policy::new(vec![]).unwrap(),
            Operation::Probe,
        )
        .unwrap();
    s.cancel_source("source");
    assert_eq!(pending.wait().await.unwrap_err(), "cancelled");
}

#[tokio::test]
async fn probe_has_independent_fifteen_second_budget_and_timeout_code() {
    let delayed = format!("lx.on('request',async()=> 'ok');setTimeout(()=>{{{INIT}}},5500);");
    assert!(run(&delayed, Operation::Probe).await.is_ok());
    assert_eq!(
        run(&delayed, resolve()).await.unwrap_err(),
        "deadline_exceeded"
    );
    let began = std::time::Instant::now();
    assert_eq!(
        run("while(true){}", Operation::Probe).await.unwrap_err(),
        "init_timeout"
    );
    assert!(began.elapsed() >= std::time::Duration::from_secs(14));
    assert!(began.elapsed() < std::time::Duration::from_secs(18));
    assert!(run(
        &format!("lx.on('request',async()=> 'ok');{INIT}"),
        Operation::Probe
    )
    .await
    .is_ok());
}

#[tokio::test]
async fn scripts_choose_strictness_and_metadata_self_checks_are_preserved() {
    let script = format!("/*\n * @name fixture\n * @description metadata\n */\nchecksum=lx.utils.crypto.md5(lx.currentScriptInfo.name+lx.currentScriptInfo.description);lx.on('request',async()=>checksum);{INIT}");
    assert_eq!(
        run(&script, resolve()).await.unwrap(),
        format!("{:x}", md5::compute("fixturemetadata"))
    );
    assert_eq!(
        run(&format!("'use strict';{script}"), Operation::Probe)
            .await
            .unwrap_err(),
        "init_error"
    );
}

#[tokio::test]
async fn long_probe_remains_promptly_cancellable() {
    let supervisor = Supervisor::default();
    let pending = supervisor
        .start_lx(
            env!("CARGO_BIN_EXE_workbench-tauri").into(),
            "owner".into(),
            "slow".into(),
            "while(true){}".into(),
            Policy::new(vec![]).unwrap(),
            Operation::Probe,
        )
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let began = std::time::Instant::now();
    supervisor.cancel_source("slow");
    assert_eq!(pending.wait().await.unwrap_err(), "cancelled");
    assert!(began.elapsed() < std::time::Duration::from_secs(2));
}

#[tokio::test]
async fn diagnostic_exceptions_preserve_fixed_ipc_errors_and_worker_recovery() {
    for body in [
        "throw new TypeError('missing crypto function')",
        "JSON.parse(undefined)",
        "return Promise.reject(new RangeError('bad parameter'))",
        "throw {get name(){throw 1}, get message(){throw 2}, get stack(){throw 3}}",
    ] {
        assert_eq!(
            run(
                &format!("{INIT}lx.on('request',async()=>{{{body}}});"),
                resolve()
            )
            .await
            .unwrap_err(),
            "script_error"
        );
    }
    assert_eq!(
        run("let = ;", Operation::Probe).await.unwrap_err(),
        "init_error"
    );
    assert!(run(
        &format!("{INIT}lx.on('request',async()=> 'recovered');"),
        resolve()
    )
    .await
    .is_ok());
}

#[tokio::test]
async fn public_mp3_fixture_probes_and_ignores_track_parameters() {
    let script = include_str!("../../examples/lx/test.js");
    assert!(run(script, Operation::Probe).await.is_ok());
    for music_info in [json!({}), json!({"songmid":"anything", "name":"arbitrary"})] {
        let result = run(
            script,
            Operation::Resolve {
                catalog: "tx".into(),
                music_info,
                quality: "128k".into(),
            },
        )
        .await
        .unwrap();
        assert_eq!(
            result,
            "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3"
        );
    }
}
