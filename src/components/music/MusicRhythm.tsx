import { memo, useEffect, useRef, type RefObject } from "react";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { player } from "../../lib/player";

const barCount = 33;
const updateInterval = 1000 / 30;
type CapturableAudio = HTMLAudioElement & { captureStream?: () => MediaStream };

/** The analyser receives a copy of the media stream. The player owns all audible output. */
export const MusicRhythm = memo(function MusicRhythm({ background }: { background?: RefObject<HTMLDivElement | null> }) {
  const element = useRef<HTMLDivElement>(null);
  const playing = usePlayerValue(() => player.playing && !player.loading);

  useEffect(() => {
    const layer = element.current;
    if (!layer || !playing) return;
    const backdrop = background?.current;
    const audio: CapturableAudio = player.audio;
    const bars = Array.from(layer.children) as HTMLElement[];
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)");
    const levels = Array<number>(barCount).fill(0);
    const bins = new Uint8Array(256);
    let context: AudioContext | undefined;
    let stream: MediaStream | undefined;
    let input: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let sampledSource: string | undefined;
    let frame = 0, lastFrame = -Infinity, stalled = false, glow = 0;

    const disconnect = () => {
      input?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      input = undefined;
      stream = undefined;
      analyser = undefined;
    };
    const connect = () => {
      const url = audio.currentSrc || audio.src;
      if (!url || url === sampledSource || audio.readyState < 2) return;
      sampledSource = url;
      disconnect();
      if (!audio.captureStream || typeof AudioContext === "undefined") return;
      try {
        stream = audio.captureStream();
        if (!stream.getAudioTracks().length) { disconnect(); return; }
        context ??= new AudioContext();
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = .65;
        input = context.createMediaStreamSource(stream);
        input.connect(analyser);
        void context.resume().catch(() => {});
      } catch { disconnect(); }
    };
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - lastFrame < updateInterval) return;
      lastFrame = now;
      connect();
      bins.fill(0);
      if (context?.state === "running") analyser?.getByteFrequencyData(bins);
      const peak = Math.max(...bins);
      const time = audio.currentTime || 0;
      const beat = Math.pow((1 + Math.cos(time * Math.PI * 3.5)) / 2, 2);
      const intensity = peak > 2 ? Math.min(1, (bins[1] + bins[2] + bins[3] + bins[4]) / 620) : .24 + beat * .45;
      glow += (intensity - glow) * .28;
      if (backdrop) {
        backdrop.style.opacity = String(.18 + glow * .72);
        backdrop.style.transform = `scale(${1 + glow * .075})`;
      }
      layer.style.opacity = String(.52 + glow * .43);
      bars.forEach((bar, i) => {
        const distance = Math.abs(i / (barCount - 1) * 2 - 1);
        const envelope = 1 - distance ** 1.6 * .62;
        const wave = (1 + Math.sin(time * 9.4 + i * .83)) / 2;
        const bin = 1 + Math.round(Math.pow(distance * 10, 1.9));
        const frequency = Math.max(bins[bin], bins[bin + 1], bins[bin + 2]) / 255;
        const value = peak > 2 ? (.12 + frequency * .7 + glow * .18) * envelope
          : (.18 + .4 * wave + .32 * beat) * envelope;
        levels[i] += (value - levels[i]) * .45;
        bar.style.transform = `scaleY(${levels[i]})`;
      });
    };
    const sync = () => {
      const disabled = document.hidden || reduced?.matches || stalled
        || document.body.classList.contains("reduce-motion");
      if (disabled) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        layer.style.opacity = "";
        if (backdrop) backdrop.style.opacity = "";
        disconnect();
        sampledSource = undefined;
        if (context?.state === "running") void context.suspend().catch(() => {});
      } else if (!frame) frame = requestAnimationFrame(draw);
    };
    const onWaiting = () => { stalled = true; sync(); };
    const onPlaying = () => { stalled = false; sync(); };
    const preferences = new MutationObserver(sync);
    preferences.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("visibilitychange", sync);
    reduced?.addEventListener?.("change", sync);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onPlaying);
    sync();
    return () => {
      cancelAnimationFrame(frame);
      preferences.disconnect();
      document.removeEventListener("visibilitychange", sync);
      reduced?.removeEventListener?.("change", sync);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onPlaying);
      disconnect();
      if (context) void context.close().catch(() => {});
      layer.style.opacity = "";
      if (backdrop) {
        backdrop.style.opacity = "";
        backdrop.style.transform = "";
      }
      bars.forEach(bar => { bar.style.transform = ""; });
    };
  }, [playing, background]);

  return <div ref={element} aria-hidden="true" className="mp-rhythm-island">
    {Array.from({ length: barCount }, (_, index) => <span key={index} />)}
  </div>;
});
