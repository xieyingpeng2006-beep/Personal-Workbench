import { useCallback, useEffect, useRef, useState } from "react";
import { RequestScope } from "../lib/requests";
import { speechWav } from "../lib/agentMedia";
import { bytesBase64 } from "../lib/agentFileEncoding";

export function useAgentCloudVoice(sessionId: string, onText: (text: string) => void, onError: (text: string) => void) {
  const scope = useRef(new RequestScope());
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [state, setState] = useState<"recording" | "transcribing" | "opening" | null>(null);
  const release = useCallback(() => {
    scope.current.cancel();
    clearTimeout(timer.current);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }, []);
  useEffect(() => { setState(null); return release; }, [sessionId, release]);

  const cancel = () => { release(); setState(null); };
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onError("当前环境无法录音。");
      return;
    }
    const id = scope.current.start();
    setState("opening");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!scope.current.isCurrent(id)) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => { if (scope.current.isCurrent(id)) { cancel(); onError("录音失败。"); } };
      recorder.onstop = async () => {
        if (!scope.current.isCurrent(id)) return;
        clearTimeout(timer.current);
        stream.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setState("transcribing");
        try {
          const audio = await speechWav(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
          if (!scope.current.isCurrent(id)) return;
          const text = await scope.current.invoke<string>(id, "deepseek_transcribe", { data: bytesBase64(audio) });
          onText(text);
        } catch (error) { if (scope.current.isCurrent(id)) onError("转写失败：" + String(error)); }
        finally { if (scope.current.isCurrent(id)) cancel(); }
      };
      recorder.start(500);
      setState("recording");
      timer.current = setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, 115_000);
    } catch (error) { if (scope.current.isCurrent(id)) { cancel(); onError("无法录音：" + String(error)); } }
  };
  const finish = () => {
    const current = recorderRef.current;
    if (current && current.state !== "inactive") current.stop();
  };
  return { state, start, finish, cancel };
}
