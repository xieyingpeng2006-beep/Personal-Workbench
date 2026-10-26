import { glassScales } from "../../lib/liquidGlass";

export interface GlassGeometry { id: string; width: number; height: number; map: string; singleRefraction?: boolean }

/** Shared by the material lab, navigation islands and playback capsules; foreground text stays sharp. */
export function LiquidGlassFilter({ id, width, height, map, singleRefraction = false, distortion = 3, aberration = 1 }: GlassGeometry & { distortion?: number; aberration?: number }) {
  const scales = glassScales(distortion, aberration, Math.min(width, height));
  return (
        <filter id={id} x="0" y="0" width={width} height={height}
          filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feImage href={map} x="0" y="0" width={width} height={height} preserveAspectRatio="none" result="lens" />
          <feTurbulence type="fractalNoise" baseFrequency=".018 .025" numOctaves="1" seed="8" result="microtexture" />
          {/* Perturb the lens field slightly, rather than displacing the whole background with noise. */}
          <feDisplacementMap in="lens" in2="microtexture" scale=".35" xChannelSelector="R" yChannelSelector="G" result="lensField" />
          {/* PNG's 128/255 is not .5. Correct it so the flat centre has exactly zero displacement. */}
          <feComponentTransfer in="lensField" result="centredLens">
            <feFuncR type="linear" slope="1.0039370078740157" intercept="-.003937007874015748" />
            <feFuncG type="linear" slope="1.0039370078740157" intercept="-.003937007874015748" />
          </feComponentTransfer>
          {/* Moving backgrounds retain the same lens/blur, using one refraction instead of three color passes. */}
          {singleRefraction ? <>
            <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.green} xChannelSelector="R" yChannelSelector="G" result="refraction" />
            <feComposite in="refraction" in2="SourceGraphic" operator="in" />
          </> : <>
          <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.red} xChannelSelector="R" yChannelSelector="G" result="redRefraction" />
          <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.green} xChannelSelector="R" yChannelSelector="G" result="greenRefraction" />
          <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.blue} xChannelSelector="R" yChannelSelector="G" result="blueRefraction" />
          <feColorMatrix in="redRefraction" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
          <feColorMatrix in="greenRefraction" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
          <feColorMatrix in="blueRefraction" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue" />
          <feComposite in="red" in2="green" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="redGreen" />
          <feComposite in="redGreen" in2="blue" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rgb" />
          <feComposite in="rgb" in2="SourceGraphic" operator="in" />
          </>}
        </filter>
  );
}
