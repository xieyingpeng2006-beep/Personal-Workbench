#![cfg(windows)]
use std::{path::PathBuf, time::Duration};
use workbench_tauri_lib::lx_source::{broker::Policy, supervisor::Supervisor};
fn exe() -> PathBuf {
    env!("CARGO_BIN_EXE_workbench-tauri").into()
}
#[tokio::test]
async fn source_removal_waits_for_worker_reaping_without_cancelling_other_sources() {
    use workbench_tauri_lib::lx_source::protocol::Operation;
    let s = Supervisor::default();
    let removed = s
        .start_lx(
            exe(),
            "window".into(),
            "removed".into(),
            "while(true){}".into(),
            Policy::new(vec![]).unwrap(),
            Operation::Probe,
        )
        .unwrap();
    let other = s
        .start_lx(
            exe(),
            "window".into(),
            "other".into(),
            "lx.on('request',()=> 'ok');setTimeout(()=>lx.send(lx.EVENT_NAMES.inited,{status:true,sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['128k']}}}),600)".into(),
            Policy::new(vec![]).unwrap(),
            Operation::Probe,
        )
        .unwrap();
    tokio::time::sleep(Duration::from_millis(150)).await;
    s.cancel_source_and_wait("removed").await.unwrap();
    assert_eq!(removed.wait().await.unwrap_err(), "cancelled");
    assert_eq!(run(&s, "removed", "'reaped'").await.unwrap(), "reaped");
    assert!(other.wait().await.is_ok());
}
async fn run(s: &Supervisor, id: &str, script: &str) -> Result<String, String> {
    s.execute(
        exe(),
        "test-window".into(),
        id.into(),
        script.into(),
        Policy::new(vec![]).unwrap(),
        Duration::from_secs(3),
    )
    .await
}
#[tokio::test]
async fn supervised_worker_and_broker_denial_roundtrip() {
    let s = Supervisor::default();
    assert_eq!(
        run(&s, "one", "Promise.resolve('健康')").await.unwrap(),
        "健康"
    );
    assert_eq!(
        run(
            &s,
            "one",
            "lx.request('https://127.0.0.1/').catch(e=>e.message)"
        )
        .await
        .unwrap(),
        "domain_forbidden"
    );
    assert_eq!(
        run(
            &s,
            "one",
            "lx.request('https://example.com/').catch(e=>e.message)"
        )
        .await
        .unwrap(),
        "domain_forbidden"
    );
}
#[tokio::test]
async fn fault_does_not_poison_supervisor() {
    let s = Supervisor::default();
    for script in [
        "while(true){}",
        "new Promise(()=>{})",
        "new Uint8Array(128*1024*1024); 'bad'",
        "throw Error('secret')",
    ] {
        assert!(run(&s, "fault", script).await.is_err());
        assert_eq!(run(&s, "healthy", "'ok'").await.unwrap(), "ok");
    }
}
#[tokio::test]
async fn cancellation_is_owner_scoped_and_reaps_before_readmission() {
    let s = Supervisor::default();
    let task = s.execute(
        exe(),
        "owner-a".into(),
        "source".into(),
        "while(true){}".into(),
        Policy::new(vec![]).unwrap(),
        Duration::from_secs(10),
    );
    tokio::pin!(task);
    tokio::select! { _= &mut task=>panic!("finished early"), _=tokio::time::sleep(Duration::from_millis(150))=>{} }
    s.cancel_owner(Some("owner-b"));
    tokio::select! { _= &mut task=>panic!("wrong owner cancelled"), _=tokio::time::sleep(Duration::from_millis(100))=>{} }
    s.cancel_owner(Some("owner-a"));
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), task)
            .await
            .unwrap()
            .unwrap_err(),
        "cancelled"
    );
    assert_eq!(run(&s, "source", "'recovered'").await.unwrap(), "recovered");
}
#[tokio::test]
async fn dropping_request_kills_worker_and_global_limits_reject_queueing() {
    let s = Supervisor::default();
    let mut a = Box::pin(s.execute(
        exe(),
        "a".into(),
        "a".into(),
        "while(true){}".into(),
        Policy::new(vec![]).unwrap(),
        Duration::from_secs(10),
    ));
    let mut b = Box::pin(s.execute(
        exe(),
        "b".into(),
        "b".into(),
        "while(true){}".into(),
        Policy::new(vec![]).unwrap(),
        Duration::from_secs(10),
    ));
    tokio::select! { _=&mut a=>panic!(), _=&mut b=>panic!(), _=tokio::time::sleep(Duration::from_millis(150))=>{} }
    assert_eq!(run(&s, "c", "'no'").await.unwrap_err(), "worker_busy");
    assert_eq!(run(&s, "a", "'no'").await.unwrap_err(), "worker_busy");
    drop(a);
    drop(b);
    for _ in 0..100 {
        match run(&s, "a", "'ok'").await {
            Ok(value) => {
                assert_eq!(value, "ok");
                return;
            }
            Err(e) if e == "worker_busy" => tokio::time::sleep(Duration::from_millis(10)).await,
            other => panic!("{other:?}"),
        }
    }
    panic!("workers not reaped");
}
