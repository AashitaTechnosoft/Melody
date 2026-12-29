"use client";

import { useEffect } from "react";
import { EDGE } from "@/components/MusicButton";
import "./MusicButton.css";

const GLYPHS = ["♪", "♫", "♩", "♬"];
const COLORS = ["var(--sm-accent)", "var(--sm-accent2)", "#f59e0b", "#e0407e", "#ee5a24"];
/** Anything taller or wider than this is a card or a row, not a button: notes only, no wave. */
const MAX_HEIGHT = 80;
const MAX_WIDTH = 480;
const SVG = "http://www.w3.org/2000/svg";

const between = (min: number, max: number) => min + Math.random() * (max - min);
const filled = (style: CSSStyleDeclaration) => style.backgroundImage !== "none" || (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent");

function span(className: string) {
  const el = document.createElement("span");
  el.className = className;
  el.setAttribute("aria-hidden", "true");
  return el;
}

/** Buttons that also play while the mouse is on them: the idea chips and "Start creating". */
const ON_HOVER = ".ideas-track button, [data-hover-music]";

/**
 * The wave of colour across the button, behind its words: once over and away, or (`hold`) in and
 * staying until `leave`. The mark is a data attribute: React may rewrite the button's classes.
 */
function wash(button: HTMLElement, style: CSSStyleDeclaration, fromRight: boolean, hold = false) {
  if (button.querySelector(":scope > .mclick-tide")) return;
  const tide = span(button.classList.contains("bg-accent") || style.backgroundImage !== "none" ? "mclick-tide" : "mclick-tide mclick-soft");
  for (const end of ["left", "right"]) {
    const edge = span(`mbtn-edge mbtn-${end}`);
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 18 80");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", EDGE);
    if (end === "left") path.setAttribute("transform", "matrix(-1 0 0 1 18 0)");
    svg.append(path);
    edge.append(svg);
    tide.append(edge);
  }
  tide.append(span("mbtn-body"));
  tide.style.setProperty("--from", fromRight ? "102%" : "-102%");
  if (hold) tide.classList.add("mclick-hold");
  const loose = style.position === "static";
  if (loose) button.style.position = "relative";
  button.dataset.mclick = "";
  button.append(tide);
  tide.addEventListener("animationend", (e) => {
    // A held wave stays when it has slid in; it goes only when it has slid out again.
    if (e.target !== tide || e.animationName === "mclick-in") return;
    tide.remove();
    delete button.dataset.mclick;
    if (loose) button.style.position = "";
  });
}

/** Sends a held wave out by the side the pointer left. */
function leave(button: HTMLElement, toRight: boolean) {
  const tide = button.querySelector<HTMLElement>(":scope > .mclick-hold");
  if (!tide) return;
  tide.style.setProperty("--from", toRight ? "102%" : "-102%");
  tide.classList.add("mclick-out");
}

/** A ring and rising notes where the button is. They sit outside it, so they play on if the page changes. */
function burst(button: HTMLElement, box: DOMRect, radius: string, notes = 7, ringed = true) {
  const layer = span("mclick-burst");
  Object.assign(layer.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  const ring = span("mclick-ring");
  ring.style.borderRadius = radius;
  if (ringed) layer.append(ring);
  const first = Math.floor(Math.random() * GLYPHS.length);
  for (let n = 0; n < notes; n++) {
    const i = first + n;
    const note = span("mbtn-note");
    Object.assign(note.style, { left: `${between(10, 90)}%`, color: COLORS[i % COLORS.length], fontSize: `${between(18, 30)}px`, animationDelay: `${n * 0.05}s` });
    note.style.setProperty("--dx", `${between(-46, 46)}px`);
    note.style.setProperty("--dy", `${-between(54, 112)}px`);
    note.style.setProperty("--turn", `${between(-32, 32)}deg`);
    const sway = span("mbtn-sway");
    sway.textContent = GLYPHS[i % GLYPHS.length];
    note.append(sway);
    layer.append(note);
  }
  // A modal dialog is drawn above everything outside it, so its buttons' notes go inside.
  (button.closest("dialog") ?? document.body).append(layer);
  window.setTimeout(() => layer.remove(), 1800);
}

/**
 * Makes every button play when clicked, as the front page's music buttons do when pointed at: a wave
 * of colour washes across it, a ring goes out and music notes rise. The ON_HOVER ones also play under
 * the mouse: the wave stays, they lift and notes keep rising. Nothing with reduced motion.
 */
export function ClickMusic() {
  useEffect(() => {
    const play = (e: MouseEvent) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !(e.target instanceof Element)) return;
      const button = e.target.closest<HTMLElement>('button, a, [role="button"]');
      // The music buttons play by themselves, as do the piano keys (named "♪ n").
      if (!button || button.matches('.mbtn, :disabled, [aria-disabled="true"], [role="switch"], [aria-label^="♪"]')) return;
      const style = getComputedStyle(button);
      const solid = filled(style);
      // A plain link in a line of text is not a button.
      if (button.tagName === "A" && !solid) return;
      const box = button.getBoundingClientRect();
      if (!box.width || !box.height) return;
      burst(button, box, style.borderRadius);
      if (solid && box.height <= MAX_HEIGHT && box.width <= MAX_WIDTH) wash(button, style, e.detail > 0 && e.clientX > box.left + box.width / 2);
    };
    let under: HTMLElement | null = null;
    let stream: number | undefined;
    const stop = (x?: number) => {
      window.clearInterval(stream);
      if (!under) return;
      const box = under.getBoundingClientRect();
      leave(under, x !== undefined && x > box.left + box.width / 2);
      delete under.dataset.mhover;
      under = null;
    };
    const over = (e: PointerEvent) => {
      // A finger has no hover: a tap is a click, which already plays.
      if (e.pointerType !== "mouse" || !(e.target instanceof Element)) return;
      const button = e.target.closest<HTMLElement>(ON_HOVER);
      if (button === under) return;
      stop(e.clientX);
      if (!button || button.matches(":disabled") || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      under = button;
      button.dataset.mhover = "";
      const style = getComputedStyle(button);
      burst(button, button.getBoundingClientRect(), style.borderRadius, 3);
      const box = button.getBoundingClientRect();
      wash(button, style, e.clientX > box.left + box.width / 2, true);
      stream = window.setInterval(() => {
        // Gone with its page, or moved from under a still mouse.
        if (!button.isConnected || !button.matches(":hover")) return stop();
        burst(button, button.getBoundingClientRect(), style.borderRadius, 1, false);
      }, 320);
    };
    const out = (e: PointerEvent) => {
      // Out of the window altogether: no other element will report the pointer.
      if (!e.relatedTarget) stop(e.clientX);
    };

    // Capture: a button that stops the click from spreading still plays.
    document.addEventListener("click", play, true);
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    return () => {
      stop();
      document.removeEventListener("click", play, true);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
    };
  }, []);
  return null;
}
