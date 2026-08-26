"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "../cn";

/**
 * A real-time visualizer for a microphone or an inbound call stream.
 *
 * ## Why this reads colors out of the DOM
 *
 * Everything else in this package styles itself with Tailwind utilities, which
 * resolve through the cascade. Canvas cannot use any of that: `fillStyle` needs a
 * resolved color string, and it is set from JavaScript that never touches the
 * cascade. Hardcoding `#22c55e` here would be exactly the review failure
 * AGENTS.md describes, and it would also break both themes.
 *
 * So the palette is still declared in the token system, as custom properties on
 * the canvas element itself, and the drawing code reads their *computed* values
 * back with `getComputedStyle`. The browser substitutes each token's value during
 * computation, so what comes back is a real color that respects the active theme
 * and `prefers-color-scheme`. `theme.css` stays the single source of truth; this
 * component only resolves it.
 *
 * The palette is re-read on a timer rather than every frame. `getComputedStyle`
 * forces a style recalculation, and doing that sixty times a second for the
 * length of a call is a cost with no benefit: a theme changes at most a few times
 * an hour, so noticing it within a second is plenty.
 *
 * ## Which variable name the bridge has to use
 *
 * The tone palettes below reference `var(--speaker-user)`, not
 * `var(--color-speaker-user)`. `theme.css` declares the `--color-*` names inside
 * `@theme inline`, which emits Tailwind utilities *without* re-declaring the
 * variables, so `var(--color-speaker-user)` compiles happily and then resolves to
 * nothing at runtime. `getComputedStyle` would hand back an empty string, the
 * palette would read as unresolved, and the waveform would never draw. The
 * `:root` semantic names are the ones that exist. Verified by compiling the theme
 * and grepping the output for both spellings.
 */

/**
 * How often the resolved palette is refreshed from the DOM, in milliseconds.
 * See the note above: this trades a barely-perceptible delay after a theme
 * switch for not forcing a style recalculation on every animation frame.
 */
const PALETTE_REFRESH_MS = 1000;

/**
 * FFT window. 1024 samples gives 512 frequency bins, which is more than enough
 * to fill sixty-odd bars while keeping each frame's analysis cheap. Doubling it
 * buys resolution no bar is wide enough to show.
 */
const FFT_SIZE = 1024;

/**
 * The analyser's own frame-to-frame smoothing. Speech is bursty, and without
 * this the bars strobe rather than move. High enough to look like a waveform,
 * low enough that a consonant still registers.
 */
const SMOOTHING_TIME_CONSTANT = 0.75;

/**
 * Fraction of the spectrum the bars are drawn from, measured up from 0 Hz.
 *
 * Telephony audio is band-limited to roughly 300-3400 Hz, and even wideband
 * speech carries almost no energy in the top half of a 24 kHz range. Spreading
 * bars across the full spectrum would leave most of them permanently flat, so
 * only the low portion is sampled.
 */
const VOICE_BAND_FRACTION = 0.55;

/**
 * Minimum drawn bar height in CSS pixels. A silent bar collapses to nothing
 * otherwise, and a row of gaps reads as a broken canvas rather than as silence.
 */
const MIN_BAR_HEIGHT = 2;

/** Thickness of the flat line shown when there is no stream, in CSS pixels. */
const IDLE_LINE_THICKNESS = 2;

/**
 * Redraw rate under `prefers-reduced-motion`, in frames per second.
 *
 * A live waveform is a readout of what is happening right now, not decoration,
 * so freezing it would remove information rather than motion. Throttling it
 * keeps the level readable while stopping it from shimmering.
 */
const REDUCED_MOTION_FPS = 8;

/**
 * Above this fraction of full scale a bar is drawn in the loud color rather than
 * the quiet tint. Low, because the point is to tell "there is signal here" from
 * "there is not", and speech spends much of its time near the bottom of the
 * scale between syllables.
 */
const QUIET_BAR_THRESHOLD = 0.04;

export type LiveWaveformTone = "user" | "agent" | "live";

/**
 * Per-tone palette, as the custom properties the drawing code reads back.
 *
 * Arbitrary *properties* rather than a `style` prop, for two reasons.
 * `React.CSSProperties` has no index signature for custom properties, so a style
 * object would need a type assertion per tone to say something these class
 * strings state without one. And as classes they pass through `cn()`, so
 * `tailwind-merge` resolves a caller overriding one of them instead of leaving
 * two declarations of the same property to the cascade.
 *
 * Written out in full per tone rather than composed from a shared prefix.
 * Tailwind's scanner extracts candidates from raw source text, so an interpolated
 * class name is never seen and emits no CSS at all — the same trap documented in
 * `Slider.tsx`.
 *
 * One table rather than a base rule plus two overrides: a tone that inherits half
 * its palette from the base is a tone whose colors can silently disagree.
 */
const toneClass = {
  user: "[--voxai-wave-bar:var(--speaker-user)] [--voxai-wave-bar-quiet:var(--speaker-user-subtle)]",
  /** Agent output rather than caller input, so the two are never confused. */
  agent:
    "[--voxai-wave-bar:var(--speaker-agent)] [--voxai-wave-bar-quiet:var(--speaker-agent-subtle)]",
  live: "[--voxai-wave-bar:var(--live)] [--voxai-wave-bar-quiet:var(--danger-subtle)]",
} satisfies Record<LiveWaveformTone, string>;

/** The three colors the drawing code needs, resolved to real color strings. */
type WaveformPalette = {
  readonly bar: string;
  readonly barQuiet: string;
  readonly idle: string;
};

/**
 * Pulls the palette off the element's computed style. Returns `null` when the
 * element is not laid out yet, in which case the caller keeps the last value.
 */
function readPalette(element: HTMLCanvasElement): WaveformPalette | null {
  const computed = getComputedStyle(element);
  const bar = computed.getPropertyValue("--voxai-wave-bar").trim();
  const barQuiet = computed.getPropertyValue("--voxai-wave-bar-quiet").trim();
  const idle = computed.getPropertyValue("--voxai-wave-idle").trim();
  if (bar === "" || barQuiet === "" || idle === "") return null;
  return { bar, barQuiet, idle };
}

/**
 * Average of one bucket of frequency bins, normalized to 0-1.
 *
 * Averaging rather than taking the peak, because a peak-per-bucket makes every
 * bar jump to full height on any broadband sound and the waveform stops
 * distinguishing loud from quiet.
 */
function bucketLevel(data: Uint8Array, from: number, to: number): number {
  let total = 0;
  let counted = 0;
  for (let index = from; index < to; index += 1) {
    // `noUncheckedIndexedAccess`: a bin can be past the end if the analyser was
    // reconfigured between sizing and reading, so a missing one is skipped
    // rather than counted as silence.
    const sample = data[index];
    if (sample === undefined) continue;
    total += sample;
    counted += 1;
  }
  if (counted === 0) return 0;
  // Byte frequency data is 0-255.
  return total / counted / 255;
}

export type LiveWaveformProps = Omit<
  React.HTMLAttributes<HTMLCanvasElement>,
  "className" | "style" | "children" | "role" | "aria-label"
> & {
  /**
   * A live stream to visualize. The component builds and owns an AudioContext
   * and AnalyserNode for it, and tears both down when the stream changes or the
   * component unmounts.
   */
  stream?: MediaStream;
  /**
   * An analyser the caller already owns, for a page that also needs the same
   * node for something else. Takes precedence over `stream`, and is never
   * disconnected or closed here: whoever created it owns its lifetime.
   */
  analyser?: AnalyserNode;
  /** How many bars to draw. Defaults to 48. */
  bars?: number;
  /** Gap between bars in CSS pixels. Defaults to 2. */
  barGap?: number;
  /**
   * Multiplier on the measured level before it becomes a bar height. Above 1
   * for a quiet line, below 1 for one that clips. Defaults to 1.
   */
  sensitivity?: number;
  /** Freezes the visualizer on the idle line without tearing down the stream. */
  paused?: boolean;
  /** Which side of the conversation this is. Defaults to `user`. */
  tone?: LiveWaveformTone;
  /**
   * What the canvas represents, announced to assistive technology. A waveform
   * conveys nothing to a screen reader, so this is the only description of it
   * that exists. Defaults to "Audio input level".
   */
  label?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function LiveWaveform({
  stream,
  analyser,
  bars = 48,
  barGap = 2,
  sensitivity = 1,
  paused = false,
  tone = "user",
  label = "Audio input level",
  className,
  ...rest
}: LiveWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  /**
   * The analyser actually being drawn from, whether borrowed or built here.
   * State rather than a ref, because the draw effect has to restart when it
   * appears.
   */
  const [activeAnalyser, setActiveAnalyser] = useState<AnalyserNode | null>(null);

  /**
   * Tuning props the draw loop reads each frame. Held in a ref so that changing
   * the sensitivity does not tear down and restart the animation, which would
   * drop a frame and, worse, restart the AudioContext handshake.
   */
  const tuningRef = useRef({ bars, barGap, sensitivity });
  tuningRef.current = { bars, barGap, sensitivity };

  // Owns the AudioContext for a `stream`, or adopts a caller's `analyser`.
  useEffect(() => {
    if (analyser !== undefined) {
      setActiveAnalyser(analyser);
      // Borrowed, so nothing to tear down. Clearing on unmount only drops this
      // component's reference.
      return () => setActiveAnalyser(null);
    }

    if (stream === undefined) {
      setActiveAnalyser(null);
      return;
    }

    const audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(stream);
    const ownAnalyser = audioContext.createAnalyser();
    ownAnalyser.fftSize = FFT_SIZE;
    ownAnalyser.smoothingTimeConstant = SMOOTHING_TIME_CONSTANT;
    source.connect(ownAnalyser);
    // Deliberately not connected to `audioContext.destination`: routing a
    // microphone back to the speakers is a feedback loop.

    // A context created outside a user gesture starts suspended, and an
    // analyser on a suspended context reports pure silence.
    if (audioContext.state === "suspended") {
      // Nothing to recover here: if the browser refuses, the waveform stays on
      // the idle line, which is already the correct fallback.
      void audioContext.resume().catch(() => undefined);
    }

    setActiveAnalyser(ownAnalyser);

    return () => {
      setActiveAnalyser(null);
      source.disconnect();
      ownAnalyser.disconnect();
      // A browser allows only a handful of live AudioContexts, so leaking one
      // per call means later calls silently fail to visualize anything.
      void audioContext.close().catch(() => undefined);
    };
  }, [stream, analyser]);

  // Sizes the backing store for the display, and runs the draw loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;

    const context = canvas.getContext("2d");
    // Null when the canvas already has a context of a different type, or when
    // the browser is out of GPU memory. Neither is recoverable, and the element
    // still carries its accessible name.
    if (context === null) return;

    let palette = readPalette(canvas);
    let paletteReadAt = 0;
    let frame = 0;
    let lastDrawAt = 0;

    /** Live CSS pixel size, kept by the ResizeObserver below. */
    let cssWidth = 0;
    let cssHeight = 0;

    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

    // Allocated once per analyser rather than per frame: a fresh 512-byte array
    // sixty times a second is pure garbage-collector pressure.
    const dataArray = new Uint8Array(activeAnalyser?.frequencyBinCount ?? FFT_SIZE / 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      cssWidth = rect.width;
      cssHeight = rect.height;
      // Rounding up: a fractional backing store leaves a blurred half-pixel
      // column at the right edge.
      const ratio = window.devicePixelRatio;
      canvas.width = Math.ceil(cssWidth * ratio);
      canvas.height = Math.ceil(cssHeight * ratio);
      // Scales the drawing surface so everything below can be written in CSS
      // pixels while still rendering at the display's real resolution. This is
      // the whole fix for a blurry canvas on a retina screen.
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const drawIdle = (colors: WaveformPalette) => {
      context.clearRect(0, 0, cssWidth, cssHeight);
      context.fillStyle = colors.idle;
      const top = (cssHeight - IDLE_LINE_THICKNESS) / 2;
      context.beginPath();
      context.roundRect(0, top, cssWidth, IDLE_LINE_THICKNESS, IDLE_LINE_THICKNESS / 2);
      context.fill();
    };

    // The buffer parameter is pinned to `ArrayBuffer` rather than left as the
    // default `ArrayBufferLike`, because `getByteFrequencyData` will not accept a
    // view that might be backed by a `SharedArrayBuffer`.
    const drawBars = (
      colors: WaveformPalette,
      source: AnalyserNode,
      data: Uint8Array<ArrayBuffer>,
    ) => {
      const { bars: barCount, barGap: gap, sensitivity: gain } = tuningRef.current;
      context.clearRect(0, 0, cssWidth, cssHeight);

      const barWidth = (cssWidth - gap * (barCount - 1)) / barCount;
      // Too many bars for the available width leaves nothing to draw, and a
      // negative width throws. The idle line is the honest fallback.
      if (barWidth <= 0 || barCount <= 0) {
        drawIdle(colors);
        return;
      }

      source.getByteFrequencyData(data);

      // Only the speech band is spread across the bars; see VOICE_BAND_FRACTION.
      const usableBins = Math.max(Math.floor(data.length * VOICE_BAND_FRACTION), barCount);
      const binsPerBar = usableBins / barCount;
      const middle = cssHeight / 2;
      const maxHalfHeight = middle;

      for (let index = 0; index < barCount; index += 1) {
        const level = bucketLevel(
          data,
          Math.floor(index * binsPerBar),
          Math.floor((index + 1) * binsPerBar),
        );
        const scaled = Math.min(level * gain, 1);
        const halfHeight = Math.max(scaled * maxHalfHeight, MIN_BAR_HEIGHT / 2);

        // Quiet bars use the subtle tint so the waveform still has a visible
        // baseline shape during a pause, instead of a row of identical stubs.
        context.fillStyle = scaled > QUIET_BAR_THRESHOLD ? colors.bar : colors.barQuiet;

        const left = index * (barWidth + gap);
        const top = middle - halfHeight;
        const height = halfHeight * 2;
        context.beginPath();
        context.roundRect(left, top, barWidth, height, Math.min(barWidth / 2, halfHeight));
        context.fill();
      }
    };

    const render = (timestamp: number) => {
      frame = requestAnimationFrame(render);

      if (palette === null || timestamp - paletteReadAt > PALETTE_REFRESH_MS) {
        palette = readPalette(canvas) ?? palette;
        paletteReadAt = timestamp;
      }
      if (palette === null) return;

      if (reducedMotion.matches) {
        const minimumGap = 1000 / REDUCED_MOTION_FPS;
        if (timestamp - lastDrawAt < minimumGap) return;
        lastDrawAt = timestamp;
      }

      if (activeAnalyser === null || paused) {
        drawIdle(palette);
        return;
      }
      drawBars(palette, activeAnalyser, dataArray);
    };

    resize();
    // A ResizeObserver rather than a window resize listener, because this
    // canvas is as likely to change size from a sidebar collapsing as from the
    // window moving.
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [activeAnalyser, paused]);

  return (
    <canvas
      {...rest}
      ref={canvasRef}
      // `img` with a name rather than nothing: a bare canvas is invisible to a
      // screen reader, and a call screen where the only "is my mic working"
      // signal is a picture is unusable without this.
      role="img"
      aria-label={label}
      className={cn(
        // A canvas has no intrinsic height, so without `h-control-lg` it
        // collapses to zero and draws nothing at all.
        "block w-full h-control-lg rounded-sm",
        // The idle line's color. On the base rule rather than in the tone table
        // because silence looks the same whoever is not talking.
        "[--voxai-wave-idle:var(--meter-track)]",
        toneClass[tone],
        className,
      )}
    />
  );
}
