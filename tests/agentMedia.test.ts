import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { readFileSync, writeFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { retainWorkFile, encodeWav, runMediaTool, timedTranscript } from "../src/lib/agentMedia";
import { attachmentContent, processAttachment } from "../src/lib/agentAttachments";
import { generateArtifact, parseArtifact } from "../src/lib/agentWork";
import { RequestScope } from "../src/lib/requests";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); });
it("retains arbitrary binary bytes separately from model context and exports byte-exact", async () => {
  const id = "a".repeat(64);
  const bytes = new Uint8Array([0, 255, 127, 10]);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "agent_file_store") { expect(args).toEqual({data:"AP9/Cg=="}); return {id}; }
    if (cmd === "agent_file_read") return "AP9/Cg==";
  });
  const file = await retainWorkFile(new File([bytes], "sample.unknown"));
  expect(file.sourceId).toBe(id); expect(file.note).toContain("原文件已保留");
  expect(attachmentContent("", [file])).not.toContain("AP9/Cg==");
  const [artifact] = await runMediaTool("export_source", {sourceId:id}, [file], new RequestScope(), () => true);
  expect(await generateArtifact(artifact)).toEqual(bytes);
  await expect(runMediaTool("export_source", {sourceId:"foreign"}, [file], new RequestScope(), () => true)).rejects.toThrow("当前会话");
});
it("writes correct interleaved 16-bit WAV without changing playback", () => {
  const bytes = encodeWav([new Float32Array([-1,0,1]),new Float32Array([1,0,-1])], 48000);
  const data = new DataView(bytes.buffer);
  expect(new TextDecoder().decode(bytes.slice(0,4))).toBe("RIFF");
  expect(data.getUint32(40,true)).toBe(12); expect(data.getUint16(22,true)).toBe(2);
  expect(data.getInt16(44,true)).toBe(-32768); expect(data.getInt16(46,true)).toBe(32767);
  expect(() => encodeWav([], 48000)).toThrow();
});
it("creates real vocal MP3 references and transcript files through the audio service", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => cmd === "agent_audio_request" ? (args as {operation:string}).operation === "generate_music" ? {id:"b".repeat(64),bytes:1234} : {text:"你好",words:[{text:"你好",start:1.25,end:2,type:"word"}]} : {id:"c".repeat(64)});
  const scope = new RequestScope();
  const [song] = await runMediaTool("generate_music", {name:"歌曲",prompt:"中文人声",seconds:60,instrumental:false}, [], scope, () => true);
  expect(song.name).toBe("歌曲.mp3"); expect(song.bytes).toBe(1234);
  const files = await runMediaTool("transcribe_audio", {sourceId:song.sourceId}, [song], scope, () => true);
  expect(files.map(f=>f.name)).toEqual(["歌曲-转录.txt","歌曲-转录.srt","歌曲-转录.lrc"]);
  expect(files[1].content).toContain("00:00:01,250 --> 00:00:02,000");
  expect(files[2].content).toContain("[00:01.25]你好");
});
it("does not commit late paid audio responses after cancellation", async () => {
  let resolve!: (v: unknown) => void;
  vi.mocked(invoke).mockImplementation(cmd => cmd === "agent_audio_request" ? new Promise(r=>{resolve=r;}) : Promise.resolve());
  const scope = new RequestScope();
  const result = runMediaTool("generate_music", {name:"song",prompt:"vocal",seconds:60,instrumental:false}, [], scope, () => true);
  scope.cancel(); resolve({id:"x",bytes:1});
  await expect(result).rejects.toThrow("取消");
  expect(invoke).toHaveBeenCalledWith("cancel_request", expect.objectContaining({requestId:expect.any(String)}));
});
it("filters invalid timestamps and does not invent transcription", () => {
  expect(timedTranscript([{text:"bad",start:NaN,end:3,type:"word"}],"srt")).toBe("");
});
it("reads OpenDocument text and lists ZIP entries without extracting payloads", async () => {
  const odt = zipSync({"content.xml":strToU8('<doc xmlns:t="urn:test"><t:p>中文正文</t:p></doc>')});
  expect((await processAttachment(new File([odt],"a.odt"))).text).toContain("中文正文");
  const zip = zipSync({"../../outside.exe":strToU8("not executable here")});
  const result = await processAttachment(new File([zip],"a.zip"));
  expect(result.text).toContain("outside.exe"); expect(result.text).not.toContain("not executable here");
});
it("generates a real paginated Chinese PDF with embedded font", async () => {
  const font = readFileSync("public/fonts/NotoSansSC-Regular.ttf");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok:true,arrayBuffer:async()=>font.buffer.slice(font.byteOffset,font.byteOffset+font.byteLength)}));
  const bytes = await generateArtifact(parseArtifact({name:"报告",format:"pdf",title:"测试报告",content:"# 中文报告\n" + "中文正文与 English 123。\n".repeat(90)}));
  if (process.env.WB_PDF_OUTPUT) writeFileSync(process.env.WB_PDF_OUTPUT, bytes);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBeGreaterThan(1); expect(pdf.getTitle()).toBe("测试报告");
  expect(pdf.getPage(0).node.Resources()?.toString()).toContain("Font");
}, 30000);
it("preserves code extensions and validates JSON instead of silently producing broken JSON", async () => {
  const artifact = parseArtifact({name:"script.py",format:"text",title:"code",content:"print('hello')"});
  expect(artifact.name).toBe("script.py"); expect(new TextDecoder().decode(await generateArtifact(artifact))).toBe("print('hello')");
  await expect(generateArtifact(parseArtifact({name:"data",format:"json",title:"data",content:"bad"}))).rejects.toThrow();
  expect(() => parseArtifact({name:"fake.pdf",format:"text",title:"fake",content:"not PDF"})).toThrow();
});
it("creates real ZIP files and rejects traversal entries", async () => {
  const make = (content: string) => parseArtifact({name:"bundle",format:"zip",title:"bundle",content});
  const zip = unzipSync(await generateArtifact(make('{"docs/readme.md":"# 正文"}')));
  expect(strFromU8(zip["docs/readme.md"])).toBe("# 正文");
  await expect(generateArtifact(make('{"../outside.txt":"bad"}'))).rejects.toThrow("安全相对路径");
});
it("decodes actual binary output and rejects malformed base64", async () => {
  const make = (content: string) => parseArtifact({name:"data.bin",format:"binary",title:"bytes",content});
  expect(await generateArtifact(make("AP8="))).toEqual(new Uint8Array([0,255]));
  await expect(generateArtifact(make("not-base64"))).rejects.toThrow("Base64");
});
