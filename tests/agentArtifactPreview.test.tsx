import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentArtifactPreview } from "../src/components/AgentArtifactPreview";
import { generateArtifact, type WorkArtifact } from "../src/lib/agentWork";
import { processAttachment } from "../src/lib/agentAttachments";
vi.mock("../src/lib/agentWork",()=>({generateArtifact:vi.fn()}));
vi.mock("../src/lib/agentAttachments",()=>({processAttachment:vi.fn()}));
const artifact=(id:string,name:string):WorkArtifact=>({id,name,title:name,format:"file",content:"",bytes:10,sourceId:id});
beforeEach(()=>{vi.resetAllMocks();vi.mocked(generateArtifact).mockResolvedValue(new Uint8Array([1,2,3]));vi.mocked(processAttachment).mockResolvedValue({name:"file",mime:"text/plain",size:3,kind:"text",text:"正文"});});
afterEach(cleanup);
it("isolates late previews on artifact changes and keeps unknown content inert",async()=>{
  let finish!:(v:Uint8Array)=>void;
  vi.mocked(generateArtifact).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const a=artifact("a","old.txt"),b=artifact("b","new.html"),props={artifacts:[a,b],select:vi.fn(),close:vi.fn(),save:vi.fn()};
  vi.mocked(processAttachment).mockResolvedValue({name:"new.html",mime:"text/html",size:3,kind:"text",text:'<script>alert("no")</script>'});
  const view=render(<AgentArtifactPreview {...props} selected={a}/>);
  view.rerender(<AgentArtifactPreview {...props} selected={b}/>);
  await screen.findByText('<script>alert("no")</script>');
  await act(async()=>finish(new Uint8Array([9])));
  expect(processAttachment).toHaveBeenCalledTimes(1);expect(view.container.querySelector('script,iframe')).toBeNull();
});
it("releases image object URLs when closing or selecting a different artifact",async()=>{
  vi.stubGlobal("URL",{createObjectURL:vi.fn(()=>"blob:preview"),revokeObjectURL:vi.fn()});
  const a=artifact("a","preview.png");
  const view=render(<AgentArtifactPreview artifacts={[a]} selected={a} select={vi.fn()} close={vi.fn()} save={vi.fn()}/>);
  await screen.findByRole("img",{name:"preview.png"});view.unmount();expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");vi.unstubAllGlobals();
});
it("renders structured spreadsheet cells and preserves save and close controls",async()=>{
  const a={...artifact("a","table.xlsx"),format:"xlsx" as const,content:'[["项目","数量"],["完成",3]]'};
  const close=vi.fn(),save=vi.fn().mockResolvedValue(undefined);
  render(<AgentArtifactPreview artifacts={[a]} selected={a} select={vi.fn()} close={close} save={save}/>);
  await screen.findByRole("cell",{name:"完成"});fireEvent.click(screen.getByRole("button",{name:"另存为"}));await waitFor(()=>expect(save).toHaveBeenCalledWith(a));
  fireEvent.click(screen.getByRole("button",{name:"关闭产物预览"}));expect(close).toHaveBeenCalled();
});
