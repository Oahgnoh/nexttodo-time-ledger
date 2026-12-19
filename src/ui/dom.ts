/** Small helpers for building the plugin's DOM and SVG by hand. */

export type Child = Node | string | number | false | null | undefined;

export type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;

/** `el("div", { class: "a", onClick: fn }, "text", child)`; NextTodo's own elements (`nt-card`) come back as `HTMLElement`. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K];
export function el(tag: string, attrs?: Attrs | null, ...children: Child[]): HTMLElement;
export function el(tag: string, attrs?: Attrs | null, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (typeof value === "function" && key.startsWith("on")) {
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (value === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  append(node, children);
  return node;
}

export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
}

/** `<nt-icon name="plus" size="18">` */
export function icon(name: string, size = 20, attrs?: Attrs): HTMLElement {
  return el("nt-icon", { name, size, ...(attrs ?? {}) });
}

/** `<nt-glyph icon="..." color="...">` */
export function glyph(iconName: string, color?: string | null, size = 20): HTMLElement {
  return el("nt-glyph", { icon: iconName, ...(color ? { color } : {}), size });
}

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// ---------------------------------------------------------------- teardown

const disposers: (() => void)[] = [];

/** Runs `fn` when the view it belongs to is drawn again or taken away (charts' observers, timers). */
export function onDispose(fn: () => void): void {
  disposers.push(fn);
}

/** Call before replacing a view's nodes, so nothing keeps watching what is gone. */
export function dispose(): void {
  const list = disposers.splice(0);
  for (const fn of list) {
    try {
      fn();
    } catch {
      /* a disposed observer that is already gone */
    }
  }
}

// ---------------------------------------------------------------- responsive chart host

/** A host that draws its chart from `build(width)` and redraws it when its width changes. */
export function responsive(build: (width: number) => Node, initial = 320, className = "chart-host"): HTMLElement {
  const host = el("div", { class: className });
  let width = 0;
  let frame = 0;
  const paint = (next: number) => {
    width = next;
    host.replaceChildren(build(next));
  };
  paint(initial);
  let observer: ResizeObserver | null = null;
  let pending = 0;
  let nextWidth = 0;
  const watch = () => {
    if (typeof ResizeObserver === "undefined") return;
    observer = new ResizeObserver((entries) => {
      const measured = Math.round(entries[0].contentRect.width);
      if (measured <= 0 || Math.abs(measured - width) < 1) return;
      nextWidth = measured;
      // Paint on the next frame, not inside the observer: redrawing changes the host's height, which the
      // observer sees again and the browser reports as "loop completed with undelivered notifications".
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        if (nextWidth <= 0 || Math.abs(nextWidth - width) < 1) return;
        paint(nextWidth);
      });
    });
    observer.observe(host);
  };
  if (host.isConnected) watch();
  else
    frame = requestAnimationFrame(() => {
      if (host.isConnected) watch();
    });
  onDispose(() => {
    cancelAnimationFrame(frame);
    if (pending) cancelAnimationFrame(pending);
    observer?.disconnect();
  });
  return host;
}

/** Runs `fn` once the next frame arrives and the host has its real width; cancels with the view. */
export function afterLayout(fn: () => void): void {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(fn);
  });
  onDispose(() => cancelAnimationFrame(frame));
}
