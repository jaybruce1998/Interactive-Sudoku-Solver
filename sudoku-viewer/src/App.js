import React, { useEffect, useMemo, useState, useRef } from "react";

/* =================== Parsing & Model =================== */

const allDigits = new Set([1,2,3,4,5,6,7,8,9]);

function parseLine(raw, idx) {
  const lineNo = idx + 1;
  let s = raw.replace(/\r/g, "");

  // Count leading tabs (for nesting UI)
  const leading = s.match(/^\s*/)?.[0] ?? "";
  const tabCount = (leading.match(/\t/g) || []).length;

  s = s.trim();
  if (s.length === 0) return { line: lineNo, raw, type: "other", tabCount };

  // Done line (acts as virtual closer for any unmatched '?')
  if (/^done$/i.test(s)) {
    return { line: lineNo, raw, type: "done", tabCount };
  }

  // died line: capture r,c so we can highlight the cell
  let dm = s.match(/^r(\d+)c(\d+)\s+died\.?$/i);
  if (dm) {
    return { line: lineNo, raw, type: "died", r: +dm[1], c: +dm[2], tabCount };
  }

  // elimination: rNcM != k
  let m = s.match(/^r(\d+)c(\d+)\s*!=\s*(\d+)\s*$/i);
  if (m) {
    const r = +m[1], c = +m[2], n = +m[3];
    return {
      line: lineNo, raw, type: "eliminate",
      r, c, n, closesBlockOf: { r, c, n }, tabCount
    };
  }

  // placements: rNcM = k[!|?]?
  m = s.match(/^r(\d+)c(\d+)\s*=\s*(\d+)([!?])?\s*$/i);
  if (m) {
    const r = +m[1], c = +m[2], n = +m[3];
    const suf = m[4];
    if (suf === "!") return { line: lineNo, raw, type: "assert", r, c, n, tabCount };
    if (suf === "?") return { line: lineNo, raw, type: "guessStart", r, c, n, opensBlock: true, tabCount };
    return { line: lineNo, raw, type: "naked", r, c, n, tabCount };
  }

  return { line: lineNo, raw, type: "other", tabCount };
}

function matchBlocks(steps) {
  const stack = []; // { key, idx }
  const keyOf = (r,c,n) => `${r}:${c}:${n}`;

  let doneIdx = -1;
  steps.forEach((st, i) => {
    if (st.type === "done") doneIdx = i;
  });

  steps.forEach((st, i) => {
    if (st.type === "guessStart" && st.r && st.c && st.n) {
      stack.push({ key: keyOf(st.r, st.c, st.n), idx: i });
    } else if (st.type === "eliminate" && st.closesBlockOf) {
      const k = keyOf(st.closesBlockOf.r, st.closesBlockOf.c, st.closesBlockOf.n);
      for (let j = stack.length - 1; j >= 0; j--) {
        if (stack[j].key === k) {
          const openIdx = stack[j].idx;
          steps[openIdx].matchIndex = i; // open -> close
          steps[i].matchIndex = openIdx; // close -> open
          stack.splice(j, 1);
          break;
        }
      }
    }
  });

  // Any unmatched '?' gets paired with Done (if present)
  if (doneIdx >= 0 && stack.length) {
    for (const item of stack) {
      const openIdx = item.idx;
      // Only add if this guessStart didn't already get a matchIndex
      if (steps[openIdx] && steps[openIdx].matchIndex == null) {
        steps[openIdx].matchIndex = doneIdx;
        // Note: we do NOT set the reverse link on Done (it can close many).
      }
    }
  }

  return steps;
}

function parseFile(text) {
  const rawLines = text.split(/\n/);
  return matchBlocks(rawLines.map(parseLine));
}

/* =================== Sudoku Mechanics =================== */

function peers(r, c) {
  const out = [];
  for (let i = 1; i <= 9; i++) if (i !== c) out.push([r, i]);
  for (let i = 1; i <= 9; i++) if (i !== r) out.push([i, c]);
  const br = Math.floor((r - 1) / 3) * 3 + 1;
  const bc = Math.floor((c - 1) / 3) * 3 + 1;
  for (let dr = 0; dr < 3; dr++)
    for (let dc = 0; dc < 3; dc++) {
      const rr = br + dr, cc = bc + dc;
      if (rr !== r || cc !== c) out.push([rr, cc]);
    }
  const seen = new Set();
  const uniq = [];
  for (const p of out) {
    const k = `${p[0]}:${p[1]}`;
    if (!seen.has(k)) { seen.add(k); uniq.push(p); }
  }
  return uniq;
}

function emptyBoard() {
  return Array.from({length:9}, () =>
    Array.from({length:9}, () => ({
      value: null,
      source: null, // "assert" | "guessStart" | "naked"
      candidates: new Set(allDigits)
    }))
  );
}

function applyPlacement(board, r, c, n, source) {
  const rr = r - 1, cc = c - 1;
  const cell = board[rr][cc];
  cell.value = n;
  cell.source = source;
  cell.candidates = new Set([n]);
  for (const [pr, pc] of peers(r, c)) {
    const pcell = board[pr - 1][pc - 1];
    if (pcell.value == null && pcell.candidates.has(n)) pcell.candidates.delete(n);
  }
}

function eliminate(board, r, c, n) {
  const rr = r - 1, cc = c - 1;
  const cell = board[rr][cc];
  if (cell.value == null) cell.candidates.delete(n);
}

/**
 * Build the board as of targetIdx, with these rules:
 * - At a '!=' line, ignore the entire matching '?' block (open..close-1),
 *   then apply the '!=' elimination.
 * - At other lines, apply normally in order.
 * - 'died.' lines don't change the board.
 * - 'Done' doesn't change the board; it's a display-only step.
 */
function boardAt(steps, targetIdx) {
  const b = emptyBoard();
  const end = Math.min(targetIdx, steps.length - 1);
  if (end < 0) return { board: b, current: undefined };

  // Mark indices excluded due to closed guesses:
  const excluded = new Array(steps.length).fill(false);
  for (let i = 0; i <= end; i++) {
    const st = steps[i];
    // Only real '!=' closes cause rollback
    if (st && st.type === "eliminate" && st.matchIndex != null) {
      const openIdx = st.matchIndex;
      const closeIdx = i;
      for (let k = openIdx; k < closeIdx; k++) excluded[k] = true; // open..close-1
    }
  }

  // Apply steps up to end, skipping excluded indices.
  for (let i = 0; i <= end; i++) {
    const st = steps[i];
    if (!st) break;
    if (excluded[i]) continue;

    if (st.type === "assert" && st.r && st.c && st.n) applyPlacement(b, st.r, st.c, st.n, "assert");
    else if (st.type === "naked" && st.r && st.c && st.n) applyPlacement(b, st.r, st.c, st.n, "naked");
    else if (st.type === "guessStart" && st.r && st.c && st.n) applyPlacement(b, st.r, st.c, st.n, "guessStart");
    else if (st.type === "eliminate" && st.r && st.c && st.n) eliminate(b, st.r, st.c, st.n);
    // died/other/done: no changes to board state
  }

  return { board: b, current: steps[targetIdx] };
}

function defaultSelected(steps) {
  for (let i = steps.length - 1; i >= 0; i--)
    if (steps[i].type === "assert") return i;
  return Math.max(0, steps.length - 1);
}

/* =================== Components =================== */

function SudokuGrid({ board, current }) {
  // active cell (for outline)
  const actR = current && current.r ? current.r : -1;
  const actC = current && current.c ? current.c : -1;

  const gridStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(9, 1fr)",
    width: "min(70vh, 70vw)",
    aspectRatio: "1 / 1",
    background: "#fff",
    borderRadius: 16,
    boxShadow: "0 1px 6px rgba(0,0,0,.12)",
    overflow: "hidden",
  };

  // outline: green if died, blue otherwise
  const outlineColor = current?.type === "died" ? "#16a34a" : "#3b82f6";
  const doneSelected = current?.type === "done";

  return (
    <div style={gridStyle}>
      {board.map((row, r) =>
        row.map((cell, c) => {
          const thickRight = (c % 3 === 2);
          const thickBottom = (r % 3 === 2);
          const isActive = (r + 1 === actR && c + 1 === actC);

          // When Done is selected, render guesses as green (like naked singles)
          const displaySource =
            doneSelected && cell.source === "guessStart" ? "naked" : cell.source;

          const cellStyle = {
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderLeft: "1px solid #d1d5db",
            borderTop: "1px solid #d1d5db",
            borderRight: thickRight ? "2px solid #9ca3af" : "1px solid #d1d5db",
            borderBottom: thickBottom ? "2px solid #9ca3af" : "1px solid #d1d5db",
            boxSizing: "border-box",
            outline: isActive ? `2px solid ${outlineColor}` : "none",
            outlineOffset: -2,
            fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
          };

          return (
            <div key={`${r}-${c}`} style={cellStyle}>
              {cell.value ? (
                <div style={{
                  fontSize: 24,
                  fontWeight: 700,
                  color: displaySource === "assert" ? "#111827"
                        : displaySource === "guessStart" ? "#dc2626"
                        : "#166534",
                }}>
                  {cell.value}
                </div>
              ) : (
                <div style={{
                  position: "absolute",
                  inset: 0,
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gridTemplateRows: "repeat(3, 1fr)",
                  fontSize: 11,
                  color: "#6b7280",
                  padding: 4,
                }}>
                  {Array.from({length:9}, (_, k) => (
                    <div key={k} style={{display:"flex",alignItems:"center",justifyContent:"center"}}>
                      {cell.candidates.has(k+1) ? (k+1) : ""}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

export default function App() {
  const [text, setText] = useState(
`r1c1=1!
r1c2=2!
r1c3=3!
r1c4=4!
r1c5=5!
r1c6=6!
r1c7=7!
r1c8=8!
r2c1=4!
r2c3=6!
r3c1=7!
r3c7=8!
r1c9=9
r2c2=5?
\tr3c2=9
\tr3c3 died.
r2c2!=5
r2c2=8?
\tr3c2=5?
\t\tr3c3=9
Done`
  );
  const [steps, setSteps] = useState(() => parseFile(text));
  const [collapsed, setCollapsed] = useState(new Set()); // indices of collapsed ?-openers
  const [selected, setSelected] = useState(() => defaultSelected(steps));
  const [intervalMs, setIntervalMs] = useState(100);
  const [intervalText, setIntervalText] = useState(String(intervalMs));

  const [auto, setAuto] = useState(false);

  const linesScrollRef = useRef(null);
  const lineRefs = useRef({}); // map: idx -> element

  useEffect(() => {
    const s = parseFile(text);
    setSteps(s);
    setCollapsed(new Set());
    setSelected(defaultSelected(s));
  }, [text]);

  // Visible indices (collapsed blocks hidden; keep closing line visible)
  const visibleIndices = useMemo(() => {
    const ranges = [];
    collapsed.forEach((openIdx) => {
      const opener = steps[openIdx];
      if (opener && opener.type === "guessStart" && opener.matchIndex != null) {
        ranges.push([openIdx, opener.matchIndex]);
      }
    });
    ranges.sort((a,b)=>a[0]-b[0]);

    const isHidden = (i) => ranges.some(([o, c]) => i > o && i < c); // interior only

    const vis = [];
    for (let i = 0; i < steps.length; i++) {
      if (!isHidden(i)) vis.push(i);
    }
    return vis;
  }, [steps, collapsed]);

  // Keep selection valid/visible when collapsing
  useEffect(() => {
    if (visibleIndices.length === 0) return;
    if (!visibleIndices.includes(selected)) {
      const after = visibleIndices.find(v => v > selected);
      if (after !== undefined) {
        const pos = visibleIndices.indexOf(after);
        const prev = pos > 0 ? visibleIndices[pos - 1] : visibleIndices[0];
        setSelected(prev);
      } else {
        setSelected(visibleIndices[visibleIndices.length - 1]);
      }
    }
  }, [visibleIndices, selected]);

  // Auto-advance
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      const i = visibleIndices.indexOf(selected);
      if (i >= 0 && i + 1 < visibleIndices.length) setSelected(visibleIndices[i + 1]);
    }, Math.max(10, intervalMs));
    return () => clearInterval(id);
  }, [auto, intervalMs, visibleIndices, selected]);

  // Scroll selected line into view
  useEffect(() => {
    const el = lineRefs.current[selected];
    if (el && linesScrollRef.current) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [selected, visibleIndices]);

  // Navigation
  const gotoPrev = () => {
    const idx = visibleIndices.indexOf(selected);
    if (idx > 0) setSelected(visibleIndices[idx - 1]);
  };
  const gotoNext = () => {
    const idx = visibleIndices.indexOf(selected);
    if (idx >= 0 && idx + 1 < visibleIndices.length) setSelected(visibleIndices[idx + 1]);
  };

  // Build board for selection (with guess-block rollback at '!=')
  const { board, current } = useMemo(() => boardAt(steps, selected), [steps, selected]);

  /* =================== Layout =================== */
  const appGrid = {
    display: "grid",
    gridTemplateColumns: "1fr 1.2fr 0.8fr",
    gap: 16,
    height: "100vh",
    overflow: "hidden",
    padding: 16,
    boxSizing: "border-box",
    background: "#f7f7fb",
  };

  const panel = {
    background: "#fff",
    borderRadius: 16,
    border: "1px solid #e5e7eb",
    boxShadow: "0 1px 6px rgba(0,0,0,.06)",
    minHeight: 0,
  };

  const leftPanel = { ...panel, display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" };
  const leftHeader = { padding: 12, borderBottom: "1px solid #e5e7eb", display: "flex", alignItems: "center", gap: 8, flex: "0 0 auto" };
  const linesContainer = { padding: 12, paddingTop: 8, overflowY: "auto", flex: "1 1 auto", minHeight: 0 };
  const midPanel = { ...panel, display: "flex", flexDirection: "column", alignItems: "center", padding: 12, height: "100%", overflow: "hidden" };
  const midControls = { display: "flex", gap: 16, alignItems: "center", marginBottom: 8, flex: "0 0 auto" };
  const midGridHolder = { flex: "1 1 auto", minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center" };
  const rightPanel = { ...panel, padding: 16, height: "100%", overflow: "hidden", fontSize: 14 };

  return (
    <div style={appGrid}>
      {/* LEFT: file viewer (scrolls) */}
      <div style={leftPanel}>
        <div style={leftHeader}>
          <input
            type="file"
            accept=".txt,.log,.md,.any"
            onChange={(e)=> {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => setText(String(reader.result ?? ""));
              reader.readAsText(file);
            }}
          />
          <button
            onClick={() => setAuto(a=>!a)}
            style={{
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid #d1d5db",
              background: auto ? "#16a34a" : "#e5e7eb",
              color: auto ? "#fff" : "#111",
              cursor: "pointer",
            }}
          >
            {auto ? "Auto: ON" : "Auto: OFF"}
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>Interval</span>
            <input
			  type="text"                      // allow empty while editing
			  inputMode="numeric"              // mobile-friendly keypad
			  value={intervalText}
			  onChange={(e) => {
				const v = e.target.value;
				setIntervalText(v);            // let it be '', '5', '50', etc.

				// live-update the numeric state only when it's a valid number
				if (v !== "" && /^(\d+)$/.test(v)) {
				  const n = Math.max(1, parseInt(v, 10));
				  setIntervalMs(n);
				}
			  }}
			  onBlur={() => {
				// commit/clamp on blur
				const v = intervalText;
				if (/^(\d+)$/.test(v)) {
				  const n = Math.max(1, parseInt(v, 10));
				  setIntervalMs(n);
				  setIntervalText(String(n));
				} else {
				  // revert to current numeric state if invalid/empty
				  setIntervalText(String(intervalMs));
				}
			  }}
			  onKeyDown={(e) => {
				if (e.key === "Enter") {
				  e.currentTarget.blur(); // trigger onBlur commit
				}
				// optional: arrow up/down to tweak by 10ms
				if (e.key === "ArrowUp") {
				  const n = Math.max(1, intervalMs + 10);
				  setIntervalMs(n);
				  setIntervalText(String(n));
				  e.preventDefault();
				}
				if (e.key === "ArrowDown") {
				  const n = Math.max(1, intervalMs - 10);
				  setIntervalMs(n);
				  setIntervalText(String(n));
				  e.preventDefault();
				}
			  }}
			  style={{ width: 70, padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: 6 }}
			/>
            <span>ms</span>
          </div>
        </div>

        <div style={linesContainer} ref={linesScrollRef}>
          <div style={{ color: "#6b7280", fontSize: 12, marginBottom: 8 }}>
            Click a line to jump. Toggle “?” chevrons to collapse/expand blocks. Line numbers are global.
          </div>

          {/* only visible indices rendered; closing line stays visible */}
          {visibleIndices.map((i) => {
            const st = steps[i];
            const isSelected = i === selected;
            const color =
              st.type === "assert" ? "#111" :
              st.type === "guessStart" ? "#dc2626" :
              st.type === "naked" ? "#166534" :
              st.type === "eliminate" ? "#4b5563" :
              st.type === "done" ? "#0ea5e9" : "#1f2937";
            const opener = (st.type === "guessStart" && st.matchIndex != null);

            return (
              <div
                key={i}
                ref={el => (lineRefs.current[i] = el)}
                style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, whiteSpace: "nowrap" }}
              >
                {/* line number */}
                <div style={{ width: 40, textAlign: "right", color: "#9ca3af", userSelect: "none", paddingRight: 6 }}>
                  {st.line}
                </div>

                {/* collapse toggle (fixed width) */}
                <div style={{ width: 22 }}>
                  {opener ? (
                    <button
                      onClick={() => {
                        setCollapsed(prev => {
                          const next = new Set(prev);
                          if (next.has(i)) next.delete(i); else next.add(i);
                          return next;
                        });
                      }}
                      title={"Collapse/Expand"}
                      style={{
                        width: 22, height: 22, lineHeight: "20px",
                        borderRadius: 6,
                        border: "1px solid #d1d5db",
                        background: "#f3f4f6",
                        textAlign: "center",
                        cursor: "pointer",
                      }}
                    >
                      {collapsed.has(i) ? "+" : "–"}
                    </button>
                  ) : null}
                </div>

                {/* indentation spacer from original tabs */}
                <div style={{ width: st.tabCount * 16 }} />

                {/* the line button */}
                <button
                  onClick={() => setSelected(i)}
                  style={{
                    color,
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, monospace",
                    fontSize: 13,
                    padding: "3px 6px",
                    borderRadius: 6,
                    border: "1px solid",
                    borderColor: isSelected ? "#60a5fa" : "#e5e7eb",
                    background: isSelected ? "#eff6ff" : "transparent",
                    cursor: "pointer",
                  }}
                >
                  {st.raw.replace(/\t/g, "    ")}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* MIDDLE */}
      <div style={midPanel}>
        <div style={midControls}>
          <button onClick={gotoPrev} style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #d1d5db", background: "#e5e7eb", cursor: "pointer" }}>
            ◀ Prev
          </button>
          <button onClick={gotoNext} style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #d1d5db", background: "#e5e7eb", cursor: "pointer" }}>
            Next ▶
          </button>
          <div style={{ color: "#6b7280", fontSize: 13 }}>Traversal respects collapsed blocks.</div>
        </div>
        <div style={midGridHolder}>
          <SudokuGrid board={board} current={current} />
        </div>
      </div>

      {/* RIGHT */}
      <div style={rightPanel}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>Legend</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div><code>=n!</code> → certain (black)</div>
          <div><code>=n?</code> → guess (red)</div>
          <div><code>=n</code> → naked single (green)</div>
          <div><code>!=n</code> → eliminate candidate (also rolls back its guess block)</div>
          <div><code>died.</code> → contradiction marker (green outline on that cell)</div>
          <div><code>Done</code> → finalize: render guesses as green</div>
        </div>
        <div style={{ color: "#6b7280", fontSize: 12, marginTop: 12 }}>
          Rows/cols are 1-based in file. r1c4 is the left cell of the top-middle 3×3 box (grid[0][3]).
        </div>
      </div>
    </div>
  );
}
