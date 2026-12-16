import React, { useEffect, useRef } from 'react';
import { DynamicPalette } from '../types';

interface AmbientShaderProps {
  palette: DynamicPalette;
  bassEnergyRef: React.MutableRefObject<number>;
  intensity: 'subtle' | 'balanced' | 'vivid';
  isPlaying: boolean;
}

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform float u_time;
uniform float u_bass;
uniform float u_intensity;
uniform vec2 u_res;
uniform vec3 u_c0;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;

// 2D Simplex noise for organic aurora motion
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                     -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(1.0, u_res.y);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

  float t = u_time * 0.14;
  float n1 = snoise(p * 1.25 + vec2(t * 0.7, -t * 0.5));
  float n2 = snoise(p * 2.10 - vec2(t * 0.4, t * 0.65) + n1 * 0.35);

  vec2 warp = p + vec2(n1, n2) * 0.16;

  vec2 b0 = vec2(-0.32 * aspect + 0.18 * sin(t * 1.3),  0.16 + 0.16 * cos(t * 1.1));
  vec2 b1 = vec2( 0.30 * aspect + 0.17 * cos(t * 0.9),  0.20 + 0.15 * sin(t * 1.2));
  vec2 b2 = vec2( 0.04 * aspect + 0.22 * sin(t * 0.8 + 2.0), -0.24 + 0.14 * cos(t * 1.0));
  vec2 b3 = vec2(-0.18 * aspect + 0.20 * cos(t * 1.1 + 3.5), -0.20 + 0.16 * sin(t * 0.85));

  float w0 = 1.0 / (0.16 + dot(warp - b0, warp - b0) * 1.85);
  float w1 = 1.0 / (0.18 + dot(warp - b1, warp - b1) * 1.95);
  float w2 = 1.0 / (0.20 + dot(warp - b2, warp - b2) * 2.05);
  float w3 = 1.0 / (0.19 + dot(warp - b3, warp - b3) * 1.90);

  vec3 baseDark = vec3(0.032, 0.042, 0.072);
  vec3 mixCol = (u_c0 * w0 + u_c1 * w1 + u_c2 * w2 + u_c3 * w3 + baseDark * 1.35) /
                (w0 + w1 + w2 + w3 + 1.35);

  // Subtle bass pulse & contrast calibration so foreground white text stays >= 7:1
  float pulse = 1.0 + u_bass * 0.18;
  mixCol *= pulse * u_intensity;

  float lum = dot(mixCol, vec3(0.299, 0.587, 0.114));
  if (lum > 0.42) {
    mixCol *= 0.42 / lum;
  }

  float vig = smoothstep(1.22, 0.20, length(p * vec2(0.82, 1.08)));
  vec3 finalCol = mix(baseDark * 0.72, mixCol, 0.65 + 0.35 * vig);

  outColor = vec4(finalCol, 1.0);
}
`;

export const AmbientShader: React.FC<AmbientShaderProps> = ({
  palette,
  bassEnergyRef,
  intensity,
  isPlaying,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetPaletteRef = useRef(palette);
  const intensityRef = useRef(intensity);
  const playingRef = useRef(isPlaying);

  targetPaletteRef.current = palette;
  intensityRef.current = intensity;
  playingRef.current = isPlaying;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power',
    });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uBass = gl.getUniformLocation(prog, 'u_bass');
    const uInt = gl.getUniformLocation(prog, 'u_intensity');
    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uC0 = gl.getUniformLocation(prog, 'u_c0');
    const uC1 = gl.getUniformLocation(prog, 'u_c1');
    const uC2 = gl.getUniformLocation(prog, 'u_c2');
    const uC3 = gl.getUniformLocation(prog, 'u_c3');

    const cur = {
      c0: [palette.c0.r / 255, palette.c0.g / 255, palette.c0.b / 255],
      c1: [palette.c1.r / 255, palette.c1.g / 255, palette.c1.b / 255],
      c2: [palette.c2.r / 255, palette.c2.g / 255, palette.c2.b / 255],
      c3: [palette.c3.r / 255, palette.c3.g / 255, palette.c3.b / 255],
    };

    let simTime = 0;
    let smoothBass = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const resize = () => {
      // Render ambient fluid field at 0.5x scale (GPU bilinear upscaled — ultra-low GPU usage & naturally buttery!)
      const w = Math.max(320, Math.floor(window.innerWidth * 0.5));
      const h = Math.max(180, Math.floor(window.innerHeight * 0.5));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener('resize', resize);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const speed = reducedMotion.matches ? 0.05 : playingRef.current ? 1.0 : 0.28;
      simTime += dt * speed;

      const alpha = 1 - Math.exp(-3.2 * dt);
      const tp = targetPaletteRef.current;
      const lerp3 = (dst: number[], src: { r: number; g: number; b: number }) => {
        dst[0] += (src.r / 255 - dst[0]) * alpha;
        dst[1] += (src.g / 255 - dst[1]) * alpha;
        dst[2] += (src.b / 255 - dst[2]) * alpha;
      };
      lerp3(cur.c0, tp.c0);
      lerp3(cur.c1, tp.c1);
      lerp3(cur.c2, tp.c2);
      lerp3(cur.c3, tp.c3);

      smoothBass += (bassEnergyRef.current - smoothBass) * (1 - Math.exp(-10 * dt));

      const mult =
        intensityRef.current === 'subtle'
          ? 0.36
          : intensityRef.current === 'vivid'
          ? 0.66
          : 0.50;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      gl.uniform1f(uTime, simTime);
      gl.uniform1f(uBass, smoothBass);
      gl.uniform1f(uInt, mult);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform3fv(uC0, cur.c0);
      gl.uniform3fv(uC1, cur.c1);
      gl.uniform3fv(uC2, cur.c2);
      gl.uniform3fv(uC3, cur.c3);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return <canvas ref={canvasRef} className="ambient-canvas" aria-hidden="true" />;
};
