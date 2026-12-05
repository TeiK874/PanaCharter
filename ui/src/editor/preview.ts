// Renders the in-game-style note preview: a SIF-like fan of 9 judgment positions, all the
// same distance from a top-center spawn point (lane 1/9 sitting level with it, either
// side), with notes flying out from the spawn point and growing to full size as they
// arrive.
import { displayLane } from "./chart.js";
import type { Note, NoteKind } from "./chart.js";

export interface PreviewState {
  /** Current playhead time, seconds. */
  now: number;
  /** Seconds from a note's spawn to its arrival at the judgment position. */
  approachSec: number;
  notes: Note[];
  /** Judgment-position display size multiplier, 0.5-2.0 (1.0 = 100%). */
  sizeScale: number;
  /** e.g. "Measure 12 · Beat 3", already formatted (tempo/time-signature math lives in
   *  editor.ts, which has the song's tempo map — this renderer just displays it). */
  measureLabel: string;
  /** Notes/sec for the current measure and the 3 after it (index 0 = current). */
  measureNps: number[];
  /** Notes/sec for every measure across the whole song — the whole-song density strip. */
  songMeasureNps: number[];
  /** Index into songMeasureNps that's current — highlighted as the strip's playhead. */
  currentMeasureIndex: number;
  /** How far through currentMeasureIndex playback is, 0-1 — positions the exact playhead
   *  line within that measure's bar (currentMeasureIndex alone only picks the bar). */
  currentMeasureFrac: number;
  /** Song-strip position (measure index + fraction, matching songPositionAtPoint) under
   *  the pointer — while hovering OR dragging — for the seek tooltip; null when neither. */
  songHoverPos: number | null;
  /** Formatted "m:ss · Measure N" text for songHoverPos (tempo math lives in editor.ts,
   *  same reason measureLabel is pre-formatted there). */
  songHoverLabel: string | null;
  /** Lane (1-9) the pointer is currently over the lane-stats chart for, if any — see
   *  laneAtPoint(). */
  hoverLane: number | null;
  /** Size, as a fraction of full size (0-1), a normal note or a hold's head spawns at —
   *  growing to 1 as it arrives. */
  spawnScaleHead: number;
  /** The same for a hold's tail (its release marker), set separately from the head. */
  spawnScaleTail: number;
  /** Landing-ripple size multiplier (1 = the default size, 0 = no ripple). */
  rippleScale: number;
  /** How opaque a hold's ribbon is, 0-1. */
  holdOpacity: number;
  /** Size multiplier of the "PERFECT" text (1 = the default size). */
  perfectScale: number;
  /** Opacity of that text, 0-1 (0 = not shown). */
  perfectOpacity: number;
  /** Fill notes with their bright color (true), or draw them as outlines in it (false). */
  fillNotes: boolean;
  /** Color the notes by the song's attribute (Smile: the tap color, Pure: the hold color,
   *  Cool: the slide color) instead of by each note's own type. Flicks stay purple. */
  colorByAttribute: boolean;
  /** The song's attribute: 1 Smile, 2 Pure, 3 Cool. Only read when colorByAttribute is on. */
  attribute: number;
}

const LANES = 9;
/** Hold ribbon width at the judgment position, as a fraction of a judgment circle's diameter. */
const RIBBON_WIDTH_RATIO = 0.95;
/** A flick marker is a triangle whose corners sit at this multiple of the circle's radius. */
const FLICK_TRIANGLE_RATIO = 1.3;
/** The "PERFECT" text: font size on the 1920x1080 stage, how far down the fan it
 *  sits (as a fraction of the fan radius), and its timeline - 20 frames of the game's 60 fps
 *  in all: 4 growing, 11 held, 5 fading out. */
const PERFECT_FONT_PX = 72.5;
const PERFECT_Y_RATIO = 0.5;
const PERFECT_GROW_SEC = 4 / 60;
const PERFECT_FADE_AT_SEC = 15 / 60;
const PERFECT_TOTAL_SEC = 20 / 60;
/** How long, in seconds, the ripple after a note reaches its judgment position lasts. */
const RIPPLE_SEC = 0.45;
/** Judgment-position radius as a fraction of the fan radius (spawn-to-judgment distance)
 *  at sizeScale 1 — ties the drawn size to the actual layout distance, so it only changes
 *  when that distance does, not whenever the panel's raw width does. */
const JUDGE_RADIUS_RATIO = 98.75 / 644;

// Full-screen layout, measured off a 1920x1080 in-game reference screenshot: the spawn
// icon's center, the spawn-to-lane-5 distance (the fan radius every other lane is placed
// around at the same fixed angles, rather than each circle being pinned to its own pixel),
// and the header bar's vertical extent. Judgment circles there are 98.75px in radius, which
// is where JUDGE_RADIUS_RATIO above comes from. Any other window size scales this whole
// 16:9 stage uniformly to fit, centered.
const FS_REF_W = 1920;
const FS_REF_H = 1080;
const FS_SPAWN = { x: 960, y: 267.5 };
const FS_FAN_RADIUS = 644;
const FS_SPAWN_RING_R = 58;
const FS_HEADER_TOP = 33;
const FS_HEADER_BOTTOM = 92;

/** A rectangle in canvas CSS pixels. */
export interface PreviewRect {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}
/** Display size goes up to 125% (see editor.ts's size-scale control) — geometry reserves
 *  room for that worst case up front so judgment positions never clip regardless of the
 *  CURRENT size, and so their centers don't shift as the size changes. */
const JUDGE_RADIUS_MAX_SCALE = 1.25;

const COLORS = {
  judge: "#20202f",
  judgeRim: "#4a4a6e",
  tap: "#ff8fb0",
  tapRim: "#c25476",
  hold: "#6fd98b",
  holdRim: "#2c7a45",
  holdBody: "rgba(111, 217, 139, 0.35)",
  star: "#ffcf5e",
  starRim: "#c69a2e",
  /** The star inside a star note: white inside, bright yellow ring, black edges. The same
   *  black edges the slide arrow gets. */
  starFill: "#ffffff",
  starBright: "#ffe566",
  starEdge: "#000000",
  slide: "#4ea8ff",
  slideRim: "#2b6fb8",
  slideBody: "rgba(78, 168, 255, 0.35)",
  flick: "#b48cff",
  flickRim: "#7c56c9",
  /** The simultaneous-note mark: white with a thin black edge, whether notes are filled or not. */
  sim: "#ffffff",
  simEdge: "#000000",
  label: "#ffffff",
  labelStrong: "#eceaf4",
  density: "#62b1ff",
  densityNow: "#ffab49",
  judgeFs: "rgba(32, 32, 47, 0.6)",
  spawnFs: "rgba(255, 95, 168, 0.16)",
  spawnFsRim: "#ff5fa8",
  headerFs: "rgba(14, 14, 22, 0.72)",
  headerFsRim: "rgba(150, 150, 190, 0.4)",
  stripFs: "rgba(0, 0, 0, 0.55)",
  tooltipBg: "#2e2e45",
  tooltipBorder: "#4a4a6e",
};

function colorFor(kind: NoteKind): readonly [string, string, string] {
  switch (kind) {
    case "hold":
      return [COLORS.hold, COLORS.holdRim, COLORS.holdBody] as const;
    case "star":
      return [COLORS.star, COLORS.starRim, COLORS.starRim] as const;
    case "slide":
      return [COLORS.slide, COLORS.slideRim, COLORS.slideBody] as const;
    case "flick":
      return [COLORS.flick, COLORS.flickRim, COLORS.flickRim] as const;
    default:
      return [COLORS.tap, COLORS.tapRim, COLORS.tapRim] as const;
  }
}

/** The colors a note's circle, ring and ribbon are drawn in: its own type's, or - in
 *  attribute mode - the song attribute's (Smile = the tap colors, Pure = the hold colors,
 *  Cool = the slide colors). A flick is always its own purple. */
function bodyColorsFor(kind: NoteKind, byAttribute: boolean, attribute: number): readonly [string, string, string] {
  if (!byAttribute || kind === "flick") return colorFor(kind);
  return colorFor(attribute === 2 ? "hold" : attribute === 3 ? "slide" : "tap");
}

/** 0 (spawn) -> 1 (arrival), starting from `spawnScale` and growing in proportion to
 *  progress — measured off the real game, where a marker's size tracks how far along the path
 *  it is (about 0.08 of full size a tenth of the way out, about 0.63 at 65%). */
function noteScale(progress: number, spawnScale: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return spawnScale + (1 - spawnScale) * p;
}

interface LaneCounts {
  tap: number;
  hold: number;
  star: number;
  slide: number;
  flick: number;
}

/** Note counts per lane (index 0 = lane 1), broken down by kind. */
function laneCounts(notes: Note[]): LaneCounts[] {
  const counts: LaneCounts[] = Array.from({ length: LANES }, () => ({ tap: 0, hold: 0, star: 0, slide: 0, flick: 0 }));
  for (const n of notes) {
    const c = counts[n.lane - 1];
    if (c) c[n.kind]++;
  }
  return counts;
}

interface Point {
  x: number;
  y: number;
}

/** What draw() works out about the whole chart rather than about the current moment: which
 *  slide notes point where, which notes are judged together, the per-lane counts. None of it
 *  changes while the song plays, so it is kept between frames (see NotePreviewRenderer.analysis)
 *  instead of being re-sorted and re-grouped 60 times a second. */
interface NoteAnalysis {
  stamp: [number, number, number];
  /** Slide note id -> the lanes its arrow runs from and to. */
  slideLanes: Map<number, [number, number]>;
  simHeads: Set<number>;
  simTails: Set<number>;
  counts: LaneCounts[];
  /** Every moment a note reaches its judgment position (each head, and each hold's release),
   *  ascending - what the "PERFECT" text is timed from. */
  judgeTimes: Float64Array;
}

const KIND_CODE: Record<NoteKind, number> = { tap: 1, hold: 2, star: 3, slide: 4, flick: 5 };

/** A cheap fingerprint of everything in the notes the analysis reads (one pass, no
 *  allocation), so the cache stays right however the notes were edited — dragged live,
 *  undone, pasted — without every edit having to say so. */
export function notesStamp(notes: Note[]): [number, number, number] {
  let a = 0;
  let b = 0;
  for (const n of notes) {
    a += (n.t + 3 * n.dur) * (n.lane + 1);
    b += n.id * 7 + (n.slideId ?? 0) * 13 + KIND_CODE[n.kind] * 101 + (n.flickEnd ? 1009 : 0) + n.lane * 31;
  }
  return [notes.length, a, b];
}

function analyzeNotes(notes: Note[]): NoteAnalysis {
  // Slide chains: each member's arrow points toward the next member, or for a chain's last
  // member (no next), the same way as the one before it, so the end point continues showing
  // where the slide was heading.
  const slideLanes = new Map<number, [number, number]>();
  const bySlide = new Map<number, Note[]>();
  for (const n of notes) {
    if (n.kind !== "slide" || n.slideId === undefined) continue;
    let arr = bySlide.get(n.slideId);
    if (!arr) bySlide.set(n.slideId, (arr = []));
    arr.push(n);
  }
  for (const arr of bySlide.values()) {
    arr.sort((a, b) => a.t - b.t);
    for (let i = 0; i < arr.length; i++) {
      const from = i < arr.length - 1 ? arr[i] : arr[i - 1];
      const to = i < arr.length - 1 ? arr[i + 1] : arr[i];
      if (!from) continue; // single-member chain — no direction to show
      slideLanes.set(arr[i].id, [from.lane, to.lane]);
    }
  }

  // Notes judged at the same instant — each gets a horizontal tick over its own circle,
  // rather than a line spanning between them. Grouped the same way as render.ts's
  // drawSimLines (same SIM_EPS, same "anchor to the group's first member" rule) — keying by
  // exact n.t instead would miss notes whose times differ by a few float ulps (e.g. a hold's
  // computed tail vs. an independently-placed tap) even though the editor's own sim-line
  // already shows them as simultaneous.
  const SIM_EPS = 1e-6;
  // Instants include a hold's release as well as every head, same as the editor's own
  // lines: a tap landing on a hold's release is simultaneous with it. Heads and releases
  // are tracked apart because each is marked on its own circle.
  const simHeads = new Set<number>(); // ids of notes whose head is in a group of 2+
  const simTails = new Set<number>(); // ids of holds whose release is in a group of 2+
  {
    interface Instant {
      t: number;
      id: number;
      tail: boolean;
    }
    const instants: Instant[] = [];
    for (const n of notes) {
      instants.push({ t: n.t, id: n.id, tail: false });
      if (n.dur > 0) instants.push({ t: n.t + n.dur, id: n.id, tail: true });
    }
    instants.sort((a, b) => a.t - b.t);
    let group: Instant[] = [];
    const flush = () => {
      if (group.length >= 2) for (const i of group) (i.tail ? simTails : simHeads).add(i.id);
    };
    for (const i of instants) {
      if (group.length && i.t - group[0].t > SIM_EPS) {
        flush();
        group = [];
      }
      group.push(i);
    }
    flush();
  }

  const times: number[] = [];
  for (const n of notes) {
    times.push(n.t);
    if (n.dur > 0) times.push(n.t + n.dur);
  }
  const judgeTimes = Float64Array.from(times).sort();

  return { stamp: notesStamp(notes), slideLanes, simHeads, simTails, counts: laneCounts(notes), judgeTimes };
}

export class NotePreviewRenderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  // How many measures the last draw() laid the song-density strip out over — hit-testing
  // (songPositionAtPoint) needs this to invert a click's x back into a measure position,
  // and it isn't otherwise a function of the panel's own fixed geometry (unlike lanes,
  // always 9), so draw() has to remember it for whenever a pointer event asks.
  private songMeasureCount = 0;
  // Where the last draw() put the song-density strip horizontally — it spans the whole
  // panel normally, but only the header's middle section in full screen.
  private songStripX0 = 0;
  private songStripW = 0;
  private fullscreen = false;
  // Full screen only: the header's middle section (a DOM element laid out by editor.ts,
  // between its playback controls and its exit button) the density strip is drawn into.
  private fsStrip: PreviewRect | null = null;
  // The chart-wide analysis of the last notes drawn, reused while they stay the same.
  private analysis: NoteAnalysis | null = null;

  /** The analysis for `notes`, redone only if the notes have changed since the last call. */
  private analysisFor(notes: Note[]): NoteAnalysis {
    const stamp = notesStamp(notes);
    const a = this.analysis;
    if (a && a.stamp[0] === stamp[0] && a.stamp[1] === stamp[1] && a.stamp[2] === stamp[2]) return a;
    return (this.analysis = analyzeNotes(notes));
  }

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
  }

  setFullscreen(on: boolean): void {
    this.fullscreen = on;
    if (!on) this.fsStrip = null;
  }

  setFullscreenStrip(rect: PreviewRect | null): void {
    this.fsStrip = rect;
  }

  /** Uniform scale and origin of the 1920x1080 reference stage fitted into the canvas. */
  private stage(): { s: number; ox: number; oy: number } {
    const s = Math.max(0.01, Math.min(this.w / FS_REF_W, this.h / FS_REF_H));
    return { s, ox: (this.w - FS_REF_W * s) / 2, oy: (this.h - FS_REF_H * s) / 2 };
  }

  /** The full-screen header bar — as wide as the row of judgment circles (at 100% size, so
   *  it doesn't breathe with the size setting), not the whole screen — in canvas pixels. */
  fullscreenHeaderRect(): { x: number; y: number; w: number; h: number } {
    const { s, ox, oy } = this.stage();
    const half = FS_FAN_RADIUS * (1 + JUDGE_RADIUS_RATIO);
    return {
      x: ox + (FS_SPAWN.x - half) * s,
      y: oy + FS_HEADER_TOP * s,
      w: 2 * half * s,
      h: (FS_HEADER_BOTTOM - FS_HEADER_TOP) * s,
    };
  }

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Spawn point, and the radius (distance from spawn) every judgment position sits at —
   *  purely a function of the panel's own dimensions, independent of the display-size
   *  scale, so judgment positions keep a fixed center as that scale changes. The margin
   *  around the fan is sized for the LARGEST a judgment position can ever draw (see
   *  JUDGE_RADIUS_MAX_SCALE) so it never gets clipped at the top or sides, no matter the
   *  current size setting. The fan is kept in the upper part of the panel — the rest
   *  (statsTop downward) is used for the lane-stats bar chart below. */
  private geometry(): { spawn: Point; fanRadius: number; statsTop: number; comboY: number } {
    if (this.fullscreen) {
      const { s, ox, oy } = this.stage();
      const spawn = { x: ox + FS_SPAWN.x * s, y: oy + FS_SPAWN.y * s };
      // Above the spawn icon, in the clear space between it and the header.
      return { spawn, fanRadius: FS_FAN_RADIUS * s, statsTop: this.h, comboY: spawn.y - (FS_SPAWN_RING_R + 16) * s };
    }
    const edgeMargin = 3;
    // Room for the "N Combo" readout, drawn just above the spawn point.
    const topReserve = 16;
    // Reserves room for the measure/beat readout, the density chart and the lane-stats
    // chart below the fan (see statsLayout()).
    const bottomReserveFrac = 0.45;
    // judgeRadius = fanRadius * k at the largest size setting — lane 1/9 (level with
    // spawn, either side) need fanRadius + fanRadius*k to clear the sides, and their top
    // edge (spawn.y - fanRadius*k) needs to clear the combo readout above. The +10% covers
    // the judgment ring's own stroke, which is drawn centered on that radius and so extends
    // a bit further out still.
    const k = JUDGE_RADIUS_RATIO * JUDGE_RADIUS_MAX_SCALE * 1.1;
    const widthLimit = Math.max(10, (this.w / 2 - edgeMargin) / (1 + k));
    const topRegionBottom = this.h * (1 - bottomReserveFrac);
    // Lane 5 (straight down) needs spawn.y + fanRadius + fanRadius*k to clear the
    // reserved bottom area, and spawn.y itself is topReserve + fanRadius*k + edgeMargin.
    const heightLimit = Math.max(10, (topRegionBottom - edgeMargin - topReserve) / (1 + 2 * k));
    const fanRadius = Math.max(16, Math.min(widthLimit, heightLimit));
    const spawn = { x: this.w / 2, y: topReserve + fanRadius * k + edgeMargin };
    // Start the stats block right after the fan's own actual bottom edge (which is often
    // well short of topRegionBottom — e.g. whenever the fan is width- rather than
    // height-limited) rather than always at the reserved boundary, so there's no dead gap
    // between them.
    const statsTop = Math.min(topRegionBottom, spawn.y + fanRadius * (1 + k));
    // Sits just above the spawn point — where notes actually emerge from — rather than
    // at a fixed distance from the panel's edge, so it tracks the fan as its size changes.
    return { spawn, fanRadius, statsTop, comboY: spawn.y - (FS_SPAWN_RING_R * fanRadius) / FS_FAN_RADIUS - 5 };
  }

  /** How the area below the fan (from statsTop down) splits into rows — the measure/beat
   *  label, the density mini-chart, and the lane-stats chart — degrading gracefully (later
   *  rows dropped first) if the panel is too short to fit all of them. Shared by draw()
   *  and laneAtPoint() so hit-testing always matches what's actually drawn. */
  private statsLayout(statsTop: number): {
    measureY: number | null;
    npsTop: number | null;
    npsBottom: number | null;
    songTop: number | null;
    songBottom: number | null;
    laneTop: number;
    laneBottom: number;
  } {
    const top = statsTop + 4;
    // Leaves clear space below the lane-stats chart rather than running it to the edge.
    const bottom = this.h - 16;
    let cursor = top;
    let measureY: number | null = null;
    let npsTop: number | null = null;
    let npsBottom: number | null = null;
    let songTop: number | null = null;
    let songBottom: number | null = null;

    const measureRowH = 14;
    if (bottom - cursor >= measureRowH + 10) {
      measureY = cursor + 10;
      cursor += measureRowH;
    }
    const npsRowH = 36;
    if (bottom - cursor >= npsRowH + 10) {
      npsTop = cursor + 3;
      npsBottom = npsTop + npsRowH - 14;
      cursor = npsTop + npsRowH;
    }
    const songRowH = 22;
    if (bottom - cursor >= songRowH + 10) {
      songTop = cursor + 3;
      songBottom = songTop + songRowH - 6;
      cursor = songTop + songRowH;
    }
    return { measureY, npsTop, npsBottom, songTop, songBottom, laneTop: cursor, laneBottom: bottom };
  }

  /** Judgment-position display radius — proportional to the fan radius (the actual
   *  spawn-to-judgment distance), so it only grows when that distance does. */
  private judgeRadius(fanRadius: number, sizeScale: number): number {
    const scale = Math.min(2, Math.max(0.5, sizeScale));
    return fanRadius * JUDGE_RADIUS_RATIO * scale;
  }

  /** Lane 1 (rightmost) sits at angle 0, lane 9 (leftmost) at angle PI — both level with
   *  spawn, either side of it — sweeping through straight down (lane 5) in between. */
  private judgePos(spawn: Point, fanRadius: number, lane: number): Point {
    const angle = ((lane - 1) / (LANES - 1)) * Math.PI;
    return { x: spawn.x + fanRadius * Math.cos(angle), y: spawn.y + fanRadius * Math.sin(angle) };
  }

  private lerp(a: Point, b: Point, t: number): Point {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }

  draw(s: PreviewState): void {
    const { ctx, w, h } = this;
    // Never painted over: the canvas stays transparent so the jacket (and, behind it, the
    // panel's base color) — both CSS, on the wrapper — shows through.
    ctx.clearRect(0, 0, w, h);

    const { spawn, fanRadius, statsTop, comboY } = this.geometry();
    const stageScale = this.fullscreen ? this.stage().s : 1;
    this.drawCombo(s.notes, s.now, comboY, this.fullscreen ? 28 * stageScale : 12);
    const judgeRadius = this.judgeRadius(fanRadius, s.sizeScale);
    const judgePositions: Point[] = [];
    for (let lane = 1; lane <= LANES; lane++) judgePositions.push(this.judgePos(spawn, fanRadius, lane));

    for (const p of judgePositions) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, judgeRadius, 0, Math.PI * 2);
      ctx.fillStyle = this.fullscreen ? COLORS.judgeFs : COLORS.judge;
      ctx.fill();
      ctx.strokeStyle = COLORS.judgeRim;
      ctx.lineWidth = Math.max(1, judgeRadius * 0.16);
      ctx.stroke();
    }

    // The pink ring around the spawn point, sized off the fan radius (same proportion the
    // reference screenshot has) so it reads the same in the small panel as full screen.
    const ringScale = fanRadius / FS_FAN_RADIUS;
    ctx.beginPath();
    ctx.arc(spawn.x, spawn.y, FS_SPAWN_RING_R * ringScale, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.spawnFs;
    ctx.fill();
    ctx.strokeStyle = COLORS.spawnFsRim;
    ctx.lineWidth = Math.max(1.5, 4 * ringScale);
    ctx.stroke();

    const { slideLanes, simHeads, simTails, counts, judgeTimes } = this.analysisFor(s.notes);

    // Behind the notes (they pass over it, as in the game).
    if (s.perfectOpacity > 0) {
      // Sized off the fan, so it reads the same in the small panel as in full screen.
      this.drawPerfect(judgeTimes, s.now, spawn, fanRadius, (fanRadius / FS_FAN_RADIUS) * s.perfectScale, s.perfectOpacity);
    }

    for (const n of s.notes) {
      const untilHit = n.t - s.now;
      if (untilHit > s.approachSec) continue; // not spawned yet
      if (n.dur > 0) {
        if (s.now > n.t + n.dur) continue; // hold finished
      } else if (untilHit < 0) {
        continue; // already hit
      }
      const judge = judgePositions[n.lane - 1];
      if (!judge) continue;
      const headProgress = Math.min(1, Math.max(0, 1 - untilHit / s.approachSec));
      const headPos = this.lerp(spawn, judge, headProgress);
      const headRadius = judgeRadius * noteScale(headProgress, s.spawnScaleHead);
      const [fill, rim] = bodyColorsFor(n.kind, s.colorByAttribute, s.attribute);
      // flickEnd marks the RELEASE as a flick — a hold's head (dur > 0) stays hold-colored
      // and only its tail marker below turns flick-purple; a flick-ended slide chain has no
      // duration of its own, so its tail IS this note's head circle and that's what has to
      // turn flick-purple instead. Flick markers are triangles pointing back at the spawn
      // point (the lane line, the same from spawn to judgment).
      const headIsFlick = n.kind === "flick" || (n.dur === 0 && !!n.flickEnd);
      const tailIsFlick = n.dur > 0 && !!n.flickEnd;
      const towardSpawn = Math.atan2(spawn.y - judge.y, spawn.x - judge.x);
      const [tailFill, tailRim] = n.flickEnd ? [COLORS.flick, COLORS.flickRim] : [fill, rim];
      const [headFill, headRim] = n.dur === 0 && n.flickEnd ? [COLORS.flick, COLORS.flickRim] : [fill, rim];
      // Filled notes are the bright color with a darker rim, marks drawn in the rim color;
      // unfilled ones are just a ring in the bright color, marks in it too.
      const headInk = s.fillNotes ? headRim : headFill;
      const tailInk = s.fillNotes ? tailRim : tailFill;
      // The symbols inside a note (star, slide arrow) always take the color of the note's own
      // type, even when the circle itself is colored by the song attribute.
      const [kindFill, kindRim] = colorFor(n.kind);
      const [markFill, markRim] = n.dur === 0 && n.flickEnd ? [COLORS.flick, COLORS.flickRim] : [kindFill, kindRim];
      const markInk = s.fillNotes ? markRim : markFill;

      if (n.dur > 0) {
        const tailUntil = n.t + n.dur - s.now;
        const tailProgress = Math.min(1, Math.max(0, 1 - tailUntil / s.approachSec));
        const tailPos = this.lerp(spawn, judge, tailProgress);
        const tailRadius = judgeRadius * noteScale(tailProgress, s.spawnScaleTail);

        // Tapered translucent ribbon connecting head and tail.
        const dirX = fanRadius > 0 ? (judge.x - spawn.x) / fanRadius : 0;
        const dirY = fanRadius > 0 ? (judge.y - spawn.y) / fanRadius : 1;
        const perpX = -dirY;
        const perpY = dirX;
        // The ribbon's width is its own thing, not the end markers' size: measured off the real
        // game, it's linear in distance from the spawn point — a cone from nothing at the
        // spawn to about the circle's diameter at the judgment position — so it stays thin
        // near the spawn however big the markers there start out.
        // Never wider than the marker at that end, though: with the markers' own size curve
        // (spawn size + growth) a marker can be smaller than the linear ribbon at the same
        // distance, and a ribbon fatter than the note it belongs to looks wrong.
        const headHalf = Math.min(judgeRadius * RIBBON_WIDTH_RATIO * headProgress, headRadius);
        const tailHalf = Math.min(judgeRadius * RIBBON_WIDTH_RATIO * tailProgress, tailRadius);
        ctx.beginPath();
        ctx.moveTo(headPos.x + perpX * headHalf, headPos.y + perpY * headHalf);
        ctx.lineTo(tailPos.x + perpX * tailHalf, tailPos.y + perpY * tailHalf);
        ctx.lineTo(tailPos.x - perpX * tailHalf, tailPos.y - perpY * tailHalf);
        ctx.lineTo(headPos.x - perpX * headHalf, headPos.y - perpY * headHalf);
        ctx.closePath();
        // The note's own bright color, as opaque as the setting says in the middle and fading
        // out to nothing at both ends (as the game's ribbon does), over a stretch about the
        // size of a judgment circle - or a third of the ribbon, if it's short.
        const ribbonLen = Math.hypot(tailPos.x - headPos.x, tailPos.y - headPos.y);
        if (ribbonLen > 1) {
          const fade = Math.min(0.35, (judgeRadius * 1.6) / ribbonLen);
          const grad = ctx.createLinearGradient(headPos.x, headPos.y, tailPos.x, tailPos.y);
          const solid = withAlpha(fill, s.holdOpacity);
          grad.addColorStop(0, withAlpha(fill, 0));
          grad.addColorStop(fade, solid);
          grad.addColorStop(1 - fade, solid);
          grad.addColorStop(1, withAlpha(fill, 0));
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = withAlpha(fill, s.holdOpacity);
        }
        ctx.fill();

        // Tail marker (the release point).
        this.markerPath(tailPos, tailRadius, tailIsFlick, towardSpawn);
        if (s.fillNotes) {
          ctx.fillStyle = tailFill;
          ctx.fill();
        }
        ctx.lineWidth = Math.max(1, tailRadius * (s.fillNotes ? 0.18 : 0.2));
        ctx.strokeStyle = tailInk;
        ctx.stroke();

        if (simTails.has(n.id)) this.drawSimMark(tailPos, tailRadius);
      }

      this.markerPath(headPos, headRadius, headIsFlick, towardSpawn);
      if (s.fillNotes) {
        ctx.fillStyle = headFill;
        ctx.fill();
      }
      ctx.lineWidth = Math.max(1, headRadius * (s.fillNotes ? 0.18 : 0.2));
      ctx.strokeStyle = headInk;
      ctx.stroke();

      // A star note carries a star in its middle: white, with a bright yellow outline and a
      // black edge on both sides of that outline, so it reads on any note color.
      if (n.kind === "star") {
        const outer = headRadius * 0.56;
        const inner = outer * 0.42;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const r = i % 2 === 0 ? outer : inner;
          const x = headPos.x + r * Math.cos(a);
          const y = headPos.y + r * Math.sin(a);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        const starWidth = Math.max(1.2, headRadius * 0.12);
        ctx.lineJoin = "round";
        const edge = Math.max(0.75, starWidth * 0.35);
        ctx.fillStyle = COLORS.starFill;
        ctx.fill();
        // a black stroke wider than the yellow ring shows as an edge on both sides of it
        ctx.strokeStyle = COLORS.starEdge;
        ctx.lineWidth = starWidth + edge * 2;
        ctx.stroke();
        ctx.strokeStyle = COLORS.starBright;
        ctx.lineWidth = starWidth;
        ctx.stroke();
      }

      // Slide direction arrow, overlaid on top of the note's circle.
      const lanes = n.kind === "slide" ? slideLanes.get(n.id) : undefined;
      const slideFrom = lanes && judgePositions[lanes[0] - 1];
      const slideTo = lanes && judgePositions[lanes[1] - 1];
      const angle = slideFrom && slideTo ? Math.atan2(slideTo.y - slideFrom.y, slideTo.x - slideFrom.x) : undefined;
      if (angle !== undefined) {
        ctx.save();
        ctx.translate(headPos.x, headPos.y);
        ctx.rotate(angle);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(-headRadius * 0.4, -headRadius * 0.55);
        ctx.lineTo(headRadius * 0.35, 0);
        ctx.lineTo(-headRadius * 0.4, headRadius * 0.55);
        // a black edge around the arrow, like the star's, so it reads on any note color
        const arrowWidth = Math.max(1.5, headRadius * 0.4);
        ctx.strokeStyle = COLORS.starEdge;
        ctx.lineWidth = arrowWidth + Math.max(0.75, headRadius * 0.05) * 2;
        ctx.stroke();
        ctx.strokeStyle = markInk;
        ctx.lineWidth = arrowWidth;
        ctx.stroke();
        ctx.restore();
      }

      // Simultaneous-note mark, overlaid on top of the circle like the slide arrow above.
      if (simHeads.has(n.id)) this.drawSimMark(headPos, headRadius);
    }

    this.drawRipples(s.notes, s.now, judgePositions, judgeRadius, s.rippleScale, (n) =>
      bodyColorsFor(n.kind, s.colorByAttribute, s.attribute)[0],
    );

    if (this.fullscreen) {
      this.drawFullscreenHud(s);
      return;
    }

    const layout = this.statsLayout(statsTop);
    if (layout.measureY !== null) this.drawMeasureRow(s.measureLabel, layout.measureY);
    if (layout.npsTop !== null && layout.npsBottom !== null) {
      this.drawDensityChart(s.measureNps, layout.npsTop, layout.npsBottom);
    }
    if (layout.songTop !== null && layout.songBottom !== null) {
      this.drawSongDensityChart(
        s.songMeasureNps,
        s.currentMeasureIndex,
        s.currentMeasureFrac,
        layout.songTop,
        layout.songBottom,
      );
      if (s.songHoverPos !== null && s.songHoverLabel !== null) {
        this.drawSongTooltip(s.songHoverPos, s.songHoverLabel, layout.songTop);
      }
    }
    this.drawLaneStats(counts, layout.laneTop, layout.laneBottom);
    if (s.hoverLane !== null) this.drawLaneTooltip(counts, s.notes.length, s.hoverLane, layout.laneTop);
  }

  /** The simultaneous-note mark: a short horizontal bar across a marker - white, with a thin
   *  black edge so it reads on any note color (filled or not, whatever the jacket behind it). */
  private drawSimMark(pos: Point, radius: number): void {
    const { ctx } = this;
    const width = Math.max(1, radius * 0.2);
    const edge = Math.max(0.75, width * 0.15);
    ctx.beginPath();
    ctx.moveTo(pos.x - radius * 0.6, pos.y);
    ctx.lineTo(pos.x + radius * 0.6, pos.y);
    ctx.lineCap = "round";
    ctx.strokeStyle = COLORS.simEdge;
    ctx.lineWidth = width + edge * 2;
    ctx.stroke();
    ctx.strokeStyle = COLORS.sim;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  /** The path of a note marker at `pos`: a circle, or - for a flick - a triangle with its tip
   *  pointing at angle `towardSpawn` (back along the lane toward the spawn point). */
  private markerPath(pos: Point, radius: number, flick: boolean, towardSpawn: number): void {
    const { ctx } = this;
    ctx.beginPath();
    if (!flick) {
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
      return;
    }
    const r = radius * FLICK_TRIANGLE_RATIO;
    for (let i = 0; i < 3; i++) {
      const a = towardSpawn + (i * 2 * Math.PI) / 3;
      const x = pos.x + r * Math.cos(a);
      const y = pos.y + r * Math.sin(a);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.lineJoin = "round";
  }

  /** A ripple at a judgment position for a moment after a note lands on it: two rings
   *  spreading out from the circle's rim and fading. A hold lands twice — its head, and its
   *  release. Stateless like everything else here: it's a function of `now` against each
   *  note's own hit time, so scrubbing and replaying look the same as playing through. */
  private drawRipples(
    notes: Note[],
    now: number,
    judgePositions: Point[],
    judgeRadius: number,
    rippleScale: number,
    bodyColor: (n: Note) => string,
  ): void {
    const { ctx } = this;
    if (rippleScale <= 0) return;
    const size = judgeRadius * rippleScale;
    const ring = (n: Note, at: number, tailOfHold: boolean): void => {
      const age = now - at;
      if (age < 0 || age >= RIPPLE_SEC) return;
      const judge = judgePositions[n.lane - 1];
      if (!judge) return;
      const color = n.flickEnd && (tailOfHold || n.dur === 0) ? COLORS.flick : bodyColor(n);
      const p = age / RIPPLE_SEC;
      for (let i = 0; i < 2; i++) {
        const q = p - i * 0.18; // the second ring trails the first
        if (q <= 0) continue;
        const eased = 1 - (1 - q) * (1 - q);
        ctx.beginPath();
        ctx.arc(judge.x, judge.y, size * (1 + 0.75 * eased), 0, Math.PI * 2);
        ctx.globalAlpha = Math.max(0, 0.85 * (1 - q) * (1 - q));
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, size * 0.14 * (1 - q) + 1);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };
    for (const n of notes) {
      if (n.t > now) continue; // not yet landed (cheap reject; notes are time-sorted anyway)
      ring(n, n.t, false);
      if (n.dur > 0) ring(n, n.t + n.dur, true);
    }
  }

  /** Full screen's header bar: its background, and the song-density strip (which doubles as
   *  the seek bar) in the middle of it. The playback controls on its left and the exit
   *  button on its right are DOM elements laid over this canvas by editor.ts, so only the
   *  parts the canvas owns are drawn here. */
  private drawFullscreenHud(s: PreviewState): void {
    const { ctx } = this;
    const { s: scale } = this.stage();
    const bar = this.fullscreenHeaderRect();
    roundRect(ctx, bar.x, bar.y, bar.w, bar.h, 8 * scale);
    ctx.fillStyle = COLORS.headerFs;
    ctx.fill();
    ctx.strokeStyle = COLORS.headerFsRim;
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.stroke();

    const r = this.fsStrip;
    if (!r || r.x1 - r.x0 < 20) return;
    roundRect(ctx, r.x0, r.top, r.x1 - r.x0, r.bottom - r.top, 4 * scale);
    ctx.fillStyle = COLORS.stripFs;
    ctx.fill();
    ctx.save();
    ctx.clip();
    this.drawSongDensityChart(s.songMeasureNps, s.currentMeasureIndex, s.currentMeasureFrac, r.top, r.bottom, r.x0, r.x1 - r.x0);
    ctx.restore();
    if (s.songHoverPos !== null && s.songHoverLabel !== null) {
      this.drawSongTooltip(s.songHoverPos, s.songHoverLabel, r.top, r.bottom);
    }
  }

  /** The "PERFECT" text that pops up where notes land: it appears small, grows
   *  to full size, holds, then fades - restarting each time another note lands (timing and
   *  look follow the game; the whole thing lasts 20 frames at 60 fps). `scale` is the
   *  fan size relative to the full-screen stage, times the size setting. Worked out from `now` alone, so seeking just works. */
  private drawPerfect(judgeTimes: Float64Array, now: number, spawn: Point, fanRadius: number, scale: number, opacity: number): void {
    // The last landing at or before `now` (judgeTimes is ascending).
    let lo = 0;
    let hi = judgeTimes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (judgeTimes[mid] <= now) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return;
    const age = now - judgeTimes[lo - 1];
    if (age < 0 || age >= PERFECT_TOTAL_SEC) return;

    let size = 1;
    let alpha = 1;
    if (age < PERFECT_GROW_SEC) {
      const q = age / PERFECT_GROW_SEC;
      size = 0.6 + 0.4 * (1 - (1 - q) * (1 - q)); // eased out
    } else if (age > PERFECT_FADE_AT_SEC) {
      alpha = 1 - (age - PERFECT_FADE_AT_SEC) / (PERFECT_TOTAL_SEC - PERFECT_FADE_AT_SEC);
    }

    const { ctx } = this;
    const px = PERFECT_FONT_PX * scale * size;
    const cx = spawn.x;
    // Half way down the fan - where the game puts it.
    const cy = spawn.y + fanRadius * PERFECT_Y_RATIO;
    const word = "PERFECT";
    const noteL = "\u266A\u266C"; // the music notes either side
    const noteR = "\u266C\u266A";
    const wordFont = `800 ${px}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
    const noteFont = `700 ${px * 0.85}px "Segoe UI Symbol", "Segoe UI", sans-serif`;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha * opacity));
    // Set on the baseline (the capitals stand about 0.72 em above it), so the gradient below
    // can span exactly the letters whatever font ends up being used.
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.font = wordFont;
    const wordW = ctx.measureText(word).width;
    ctx.font = noteFont;
    const noteLW = ctx.measureText(noteL).width;
    const noteRW = ctx.measureText(noteR).width;
    const gap = px * 0.12;
    const total = noteLW + gap + wordW + gap + noteRW;
    let x = cx - total / 2;
    // Light at the top, pink at the bottom, over a soft cyan glow (stacked wide strokes
    // rather than a blur, which is far cheaper to draw every frame).
    const base = cy + px * 0.36;
    const grad = ctx.createLinearGradient(0, base - px * 0.72, 0, base);
    grad.addColorStop(0, "#f2feff");
    grad.addColorStop(0.5, "#cfeeff");
    grad.addColorStop(1, "rgb(255, 192, 216)");
    const glow: [number, string][] = [
      [px * 0.3, "rgba(70, 200, 255, 0.14)"],
      [px * 0.18, "rgba(90, 210, 255, 0.28)"],
      [px * 0.08, "rgba(150, 225, 255, 0.55)"],
    ];
    ctx.lineJoin = "round";
    const paint = (text: string, font: string, at: number): void => {
      ctx.font = font;
      for (const [w, c] of glow) {
        ctx.lineWidth = w;
        ctx.strokeStyle = c;
        ctx.strokeText(text, at, base);
      }
      ctx.fillStyle = grad;
      ctx.fillText(text, at, base);
    };
    paint(noteL, noteFont, x);
    x += noteLW + gap;
    paint(word, wordFont, x);
    x += wordW + gap;
    paint(noteR, noteFont, x);
    ctx.restore();
  }

  /** Running combo — notes whose hit is already resolved as of `now`. A hold/slide-into-hold
   *  resolves at its release (t + dur), matching the same "the tail counts, not the head"
   *  rule ChartDoc.comboCount uses for the full-chart total; dur is 0 for everything else,
   *  so t + dur already reduces to a plain hit-time check for those. */
  private drawCombo(notes: Note[], now: number, y: number, fontPx = 12): void {
    let combo = 0;
    for (const n of notes) if (n.t + n.dur <= now) combo++;
    const { ctx } = this;
    const cx = this.geometry().spawn.x;
    ctx.font = `700 ${fontPx}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.fillStyle = COLORS.labelStrong;
    ctx.fillText(`${combo} Combo`, cx, y);
  }

  private drawMeasureRow(label: string, y: number): void {
    const { ctx, w } = this;
    ctx.font = "11px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = COLORS.labelStrong;
    ctx.fillText(label, w / 2, y);
  }

  /** Notes/sec for the current measure (highlighted) and the 3 after it. */
  private drawDensityChart(nps: number[], top: number, bottom: number): void {
    const { ctx, w } = this;
    if (nps.length === 0 || bottom - top < 6) return;
    const margin = 8;
    const gap = 6;
    const barAreaH = bottom - top;
    const barW = Math.max(4, (w - margin * 2 - gap * (nps.length - 1)) / nps.length);
    const maxNps = Math.max(1e-6, ...nps);

    ctx.font = "10px ui-monospace, monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < nps.length; i++) {
      const x = margin + i * (barW + gap);
      const cx = x + barW / 2;
      const segH = (nps[i] / maxNps) * barAreaH;
      ctx.fillStyle = i === 0 ? COLORS.densityNow : COLORS.density;
      ctx.fillRect(x, bottom - segH, barW, segH);
      ctx.fillStyle = COLORS.label;
      ctx.fillText(nps[i].toFixed(1), cx, bottom + 11);
    }
  }

  /** Notes/sec per MEASURE across the whole song (one bar per measure, same unit as the
   *  4-measure close-up above), with the current measure highlighted and an exact playhead
   *  line within it — an at-a-glance map of where the chart gets dense, and where you
   *  currently are in it. Doubles as a seek bar; see songPositionAtPoint(). */
  private drawSongDensityChart(
    nps: number[],
    currentMeasureIndex: number,
    currentMeasureFrac: number,
    top: number,
    bottom: number,
    x0 = 0,
    width = this.w,
  ): void {
    const { ctx } = this;
    this.songMeasureCount = nps.length;
    this.songStripX0 = x0;
    this.songStripW = width;
    if (nps.length === 0 || bottom - top < 4) return;
    const barAreaH = bottom - top;
    const barW = width / nps.length;
    const maxNps = Math.max(1e-6, ...nps);
    for (let i = 0; i < nps.length; i++) {
      const segH = (nps[i] / maxNps) * barAreaH;
      if (segH <= 0) continue;
      ctx.fillStyle = i === currentMeasureIndex ? COLORS.densityNow : COLORS.density;
      ctx.fillRect(x0 + i * barW, bottom - segH, Math.max(1, barW - 0.5), segH);
    }
    const px = x0 + Math.min(width, Math.max(0, (currentMeasureIndex + currentMeasureFrac) * barW));
    ctx.strokeStyle = COLORS.densityNow;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.stroke();
  }

  /** Single-line "m:ss · Measure N" bubble above the song strip, following the pointer
   *  while hovering or dragging it (see songPositionAtPoint/songHoverPos). */
  private drawSongTooltip(pos: number, label: string, songTop: number, belowY: number | null = null): void {
    const { ctx, w } = this;
    if (this.songMeasureCount <= 0) return;
    const cx = this.songStripX0 + (pos / this.songMeasureCount) * this.songStripW;

    ctx.font = "9px ui-monospace, monospace";
    ctx.textAlign = "left";
    const padX = 6;
    const padY = 5;
    const textW = ctx.measureText(label).width;
    const boxW = textW + padX * 2;
    const boxH = 11 + padY * 2 - 2;
    const bx = Math.min(Math.max(cx - boxW / 2, 2), w - boxW - 2);
    // Full screen's strip sits at the very top of the screen, so its bubble goes below it.
    const by = belowY !== null ? belowY + 6 : Math.max(2, songTop - boxH - 4);

    roundRect(ctx, bx, by, boxW, boxH, 4);
    ctx.fillStyle = COLORS.tooltipBg;
    ctx.fill();
    ctx.strokeStyle = COLORS.tooltipBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.labelStrong;
    ctx.fillText(label, bx + padX, by + padY + 11 - 3);
  }

  /** The song-strip position (measure index + fraction within it, matching
   *  currentMeasureIndex/currentMeasureFrac) a canvas-space point maps to, for the caller
   *  to convert into an actual seek time or tooltip text (this renderer doesn't know the
   *  tempo map) — or null outside the strip's row. Lets the strip double as a seek bar.
   *  `ignoreYBounds` skips the row's vertical extent — pass true while a drag begun on the
   *  strip is already in progress, so it keeps tracking the pointer past the row's edges
   *  (standard seek-bar behavior) instead of losing the drag the moment y strays off. */
  songPositionAtPoint(x: number, y: number, ignoreYBounds = false): number | null {
    if (this.fullscreen) {
      const r = this.fsStrip;
      if (!r || this.songMeasureCount <= 0 || r.x1 <= r.x0) return null;
      if (!ignoreYBounds && (y < r.top - 6 || y > r.bottom + 6 || x < r.x0 - 6 || x > r.x1 + 6)) return null;
      return Math.min(this.songMeasureCount, Math.max(0, ((x - r.x0) / (r.x1 - r.x0)) * this.songMeasureCount));
    }
    const { statsTop } = this.geometry();
    const { songTop, songBottom } = this.statsLayout(statsTop);
    if (songTop === null || songBottom === null) return null;
    if (!ignoreYBounds && (y < songTop || y > songBottom)) return null;
    if (this.songMeasureCount <= 0) return null;
    return Math.min(this.songMeasureCount, Math.max(0, (x / this.w) * this.songMeasureCount));
  }

  /** x, width of the lane-stats bar for the i-th displayed column (0 = leftmost, stored lane 9). */
  private laneBarX(i: number): { x: number; barW: number } {
    const margin = 8;
    const gap = 3;
    const barW = Math.max(2, (this.w - margin * 2 - gap * (LANES - 1)) / LANES);
    return { x: margin + i * (barW + gap), barW };
  }

  /** Per-lane note counts, stacked by kind, in the area the fan leaves free below it. */
  private drawLaneStats(counts: LaneCounts[], top: number, bottom: number): void {
    const { ctx } = this;
    const countH = 14;
    const labelH = 13;
    const barTop = top + countH;
    const barBottom = bottom - labelH;
    if (barBottom - barTop < 8) return; // panel too short — skip rather than overlap

    const totals = counts.map((c) => c.tap + c.hold + c.star + c.slide + c.flick);
    const maxTotal = Math.max(1, ...totals);
    const barAreaH = barBottom - barTop;
    const kinds: (keyof LaneCounts)[] = ["tap", "hold", "star", "slide", "flick"];

    ctx.font = "11px ui-monospace, monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < LANES; i++) {
      // Laid out left-to-right as stored lane 9 (leftmost) .. lane 1 (rightmost), matching the
      // fan above; the label under each bar is the displayed number, 1-9 from the left.
      const lane = LANES - i;
      const c = counts[lane - 1];
      const total = totals[lane - 1];
      const { x, barW } = this.laneBarX(i);
      const cx = x + barW / 2;

      let y = barBottom;
      for (const kind of kinds) {
        const n = c[kind];
        if (n <= 0) continue;
        const segH = (n / maxTotal) * barAreaH;
        ctx.fillStyle = COLORS[kind];
        ctx.fillRect(x, y - segH, barW, segH);
        y -= segH;
      }

      ctx.fillStyle = COLORS.label;
      ctx.fillText(String(total), cx, barTop - 2);
      ctx.fillText(String(displayLane(lane)), cx, bottom - 1);
    }
  }

  /** Which lane (1-9) a canvas-space point falls over in the lane-stats chart, if any —
   *  for editor.ts to drive hover-tooltip state from pointer events. */
  laneAtPoint(x: number, y: number): number | null {
    if (this.fullscreen) return null; // no lane-stats chart in full screen
    const { statsTop } = this.geometry();
    const { laneTop, laneBottom } = this.statsLayout(statsTop);
    if (y < laneTop || y > laneBottom) return null;
    for (let i = 0; i < LANES; i++) {
      const { x: bx, barW } = this.laneBarX(i);
      if (x >= bx && x <= bx + barW) return LANES - i;
    }
    return null;
  }

  /** Breakdown for the hovered lane: its share of the whole chart, and each kind's count
   *  and share within that lane. */
  private drawLaneTooltip(allCounts: LaneCounts[], grandTotal: number, lane: number, laneTop: number): void {
    const counts = allCounts[lane - 1];
    if (!counts) return;
    const total = counts.tap + counts.hold + counts.star + counts.slide + counts.flick;
    const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

    const kinds: { key: keyof LaneCounts; label: string }[] = [
      { key: "tap", label: "Tap" },
      { key: "hold", label: "Hold" },
      { key: "star", label: "Star" },
      { key: "slide", label: "Slide" },
      { key: "flick", label: "Flick" },
    ];
    const lines = [`Lane ${displayLane(lane)}: ${total} (${pct(total, grandTotal)}%)`];
    for (const { key, label } of kinds) {
      const n = counts[key];
      if (n > 0) lines.push(`${label}: ${n} (${pct(n, total)}%)`);
    }

    const { ctx, w } = this;
    const i = LANES - lane;
    const { x, barW } = this.laneBarX(i);
    const cx = Math.min(Math.max(x + barW / 2, 4), w - 4);

    ctx.font = "9px ui-monospace, monospace";
    ctx.textAlign = "left";
    const padX = 6;
    const padY = 5;
    const lineH = 11;
    const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const boxW = textW + padX * 2;
    const boxH = lines.length * lineH + padY * 2 - 2;
    const bx = Math.min(Math.max(cx - boxW / 2, 2), w - boxW - 2);
    const by = Math.max(2, laneTop - boxH - 4);

    roundRect(ctx, bx, by, boxW, boxH, 4);
    ctx.fillStyle = COLORS.tooltipBg;
    ctx.fill();
    ctx.strokeStyle = COLORS.tooltipBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.labelStrong;
    lines.forEach((line, idx) => {
      ctx.fillText(line, bx + padX, by + padY + lineH * (idx + 1) - 3);
    });
  }
}

/** "#rrggbb" as an rgba() color with the given opacity. */
function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
