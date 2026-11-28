"use strict";

const app = document.querySelector("#app");
const tour = document.querySelector("#tour");
const prefix = "video-pilot-v1/";
const activeKey = prefix + "active";
const orders = {
  1: [["A", "S1"], ["B", "S2"]],
  2: [["B", "S1"], ["A", "S2"]]
};
let session = null;
let started = null;
let tourIndex = -1;
let autoTimer = null;
const pending = new Set();
const errors = new Set();
let storageWarning = false;

function store(key, value) {
  try { localStorage.setItem(key, value); }
  catch { storageWarning = true; }
}
function read(key) {
  try { return localStorage.getItem(key); }
  catch { storageWarning = true; return null; }
}
function save() {
  if (!session || tourIndex >= 0) return;
  // A tab still showing an old trial must not overwrite a restart in another tab.
  const saved = restore(session.id);
  if (saved && saved.attempt > session.attempt) {
    session = saved;
    render();
    return;
  }
  store(prefix + session.id, JSON.stringify(session));
}
function restore(id) {
  if (!/^\d+$/.test(id)) return null;
  try {
    const saved = JSON.parse(read(prefix + id));
    if (saved && saved.attempt === undefined) {
      saved.attempt = 1;
      for (const row of saved.rows) row.attempt = 1;
      saved.sent = Object.fromEntries(Object.keys(saved.sent).map(c => ["1/" + c, saved.sent[c]]));
    }
    if (saved) {
      for (const row of saved.rows) row.phase ??= "scored";
      const [c] = orders[saved.order][saved.block];
      if (["practice", "ready", "scored"].includes(saved.stage) &&
          !saved.rows.some(r => r.attempt === saved.attempt && r.condition === c && r.phase === "practice") &&
          (saved.stage !== "practice" || saved.index !== 0 || saved.feedback !== null)) {
        // Old sessions did not record practice. Resume their scored progress after all five answers.
        if (saved.stage === "scored") saved.scoredElapsed = saved.elapsed;
        Object.assign(saved, {stage: "practice", index: 0, feedback: null, elapsed: 0});
      }
    }
    return saved;
  }
  catch { return null; }
}
function start(id, restart = false, code) {
  if (!/^\d+$/.test(id)) return;
  let saved = restore(id);
  if (session?.id === id && (!saved || session.attempt > saved.attempt ||
      (session.attempt === saved.attempt && session.rows.length >= saved.rows.length))) saved = session;
  if (restart && (!saved || !window.confirm("This will restart all trials from the beginning. Your earlier answers are kept for the researchers. Continue?"))) return;
  session = saved && !restart ? saved : {
    id, order: Number(id.slice(-1)) % 2 ? 1 : 2, block: 0, stage: "intro",
    index: 0, feedback: null, elapsed: 0, attempt: (saved?.attempt || 0) + 1,
    rows: saved?.rows || [], sent: saved?.sent || {}
  };
  session.studyCode = code ?? saved?.studyCode ?? "";
  session.verifiedSheet = code !== undefined ? SHEET_URL : saved?.verifiedSheet;
  store(activeKey, id);
  save();
  render();
  if (["break", "end"].includes(session.stage)) sendComplete();
}
function phase() { return orders[session.order][session.block]; }
function btn(label, act, secondary = false) {
  return '<button type="button" data-act="' + act + '"' +
    (secondary ? ' class="secondary"' : '') + '>' + label + '</button>';
}
function header(showBackup) {
  const backup = showBackup ? btn("Download results", "download", true) : "";
  return '<header><span class="brand">Video comparison study</span>' + backup + '</header>' +
    (storageWarning ? '<p role="alert">This browser cannot save progress. Keep this page open and download your results.</p>' : '');
}
function welcome() {
  return `<section class="panel"><p class="kicker">Student session</p>
    <h1>Compare sign language videos</h1>
    <p>You do not need to know sign language. Allow 25–35 minutes for the two methods.</p>
    <form id="id-form" class="formbox"><label for="pid">Enter your participant ID</label>
    <input id="pid" name="participant" type="text" inputmode="numeric" pattern="[0-9]+" required autocomplete="off"><label for="scode">Enter the study code from your teacher</label><input id="scode" name="code" type="text" required autocomplete="off">
    <p id="code-status" role="status" hidden></p><button type="submit">Start study</button>
    <button type="submit" name="restart" class="secondary" hidden>Start over</button></form>
    <div class="actions">${btn("How to use (demo)", "demo", true)} <a href="guide.html">Student guide</a></div></section>`;
}
function instructions(c) {
  const text = c === "A"
    ? "Watch the target video and the four sentence examples. Click the example that shows the same sentence as the target."
    : "Watch the example on the left and the target on the right. Choose Same if they show the same sentence. Otherwise, choose Different.";
  return `<section class="panel" id="instructions"><p class="kicker">Method ${c}</p><h1>How to compare the videos</h1>
    <p>${text} Start with ${c === "A" ? "one worked example" : "two worked examples"}. Answer all five practice questions to unlock the 24 real trials.</p>
    ${btn("See worked example", "next")}</section>`;
}
function video(id, label) {
  return `<video aria-label="${label}" preload="auto" autoplay muted loop playsinline disablepictureinpicture><source src="clips/${id}.webm" type="video/webm"><source src="clips/${id}.mp4" type="video/mp4"></video>`;
}
function card(id, title, focus) {
  return `<div class="clip" id="${focus}"><span class="caption">${title}</span>${video(id, title)}</div>`;
}
function correctAnswer(c, t) {
  return c === "A" ? String(t.examples.indexOf(t.match) + 1) : (t.match ? "Same" : "Different");
}
function trialView(c, t, stage, index, feedback) {
  const worked = stage === "worked";
  const practice = stage === "practice";
  const solved = worked || feedback !== null;
  const correct = correctAnswer(c, t);
  const progress = worked ? `Example ${index + 1} of ${STUDY.worked[c].length}` :
    practice ? `Practice ${index + 1} of ${STUDY.practice[c].length}` : `Trial ${index + 1} of 24`;
  const heading = c === "A" ? "Choose the matching sentence" : "Do the sentences match?";
  const explanation = worked ? `<p class="task-note">${c === "A" ? "Sentence " + correct + " matches the target." :
    "These videos show " + (t.match ? "the same sentence." : "different sentences.")} Compare hand shape, direction, and the order of movements. Focus on the signs even when the people, clothes, or speed differ.</p>` : "";
  function option(answer, content, cardStyle) {
    const right = solved && answer === correct;
    const classes = (cardStyle ? "option" : "secondary") + (right ? " right" : "");
    return `<button type="button" id="answer-${answer}" data-answer="${answer}" class="${classes}"
      ${solved ? "disabled" : ""}>${content}${right ? '<span class="caption">Correct answer</span>' : ''}</button>`;
  }
  let comparison;
  if (c === "A") {
    const options = t.examples.map((id, i) => {
      const name = "Sentence " + (i + 1);
      return option(String(i + 1), '<span class="caption">' + name + '</span>' + video(id, name), true);
    }).join("");
    comparison = `<div class="compare-a">${card(t.target, "Target", "target")}
      <div class="example-grid" id="examples">${options}</div></div>`;
  } else {
    comparison = `<div class="compare-b">${card(t.examples[0], "Example", "example")}${card(t.target, "Target", "target")}</div>
      <div class="choice-row" id="choices">${option("Same", "Same", false)}${option("Different", "Different", false)}</div>`;
  }
  const result = feedback === null ? "" : `<span role="status" class="feedback">${feedback === correct ? "Correct" : "Not quite"}</span>`;
  return `<section><div class="trial-head"><h1>${heading}</h1><span id="progress" class="progress">${progress}</span></div>
    <p class="kicker">Method ${c}${worked ? " · Worked example" : practice ? " · Practice" : ""}</p>
    ${explanation}${comparison}${solved ? '<div class="actions">' + result + btn("Next", "next") + '</div>' : ''}</section>`;
}
function ready(c) {
  return `<section class="panel"><p class="kicker">Method ${c} · Practice complete</p><h1>Ready for the real trials?</h1>
    <p>The next 24 trials are timed. You will not see the correct answers. Watch each video at least once and answer at your own pace.</p>
    ${btn("Start real trials", "next")}</section>`;
}
function intervalPage(end, demo = false) {
  return `<section class="panel"><p class="kicker">${end ? "Both methods complete" : "First method complete"}</p>
    <h1 id="interval-title">${end ? "Study finished" : "Take a short break"}</h1>
    <p>${end ? "Thank you. Please also download your results file for your teacher." : "Rest for a moment. Continue when you are ready for the second method."}</p>
    <div class="status" id="delivery" role="status">${demo ? "Results submitted" : deliveryText()}</div>
    <div class="actions">${btn("Download results", "download", !end)}
    ${end ? btn("Return to welcome", "welcome", true) : btn("Continue to the next method", "next")}
    ${demo ? "" : btn("Start over", "restart", true)}</div></section>`;
}
function render() {
  if (tourIndex >= 0) return renderDemo();
  let content;
  if (!session) content = welcome();
  else {
    const {stage, index, feedback} = session;
    const [c, set] = phase();
    if (stage === "intro") content = instructions(c);
    else if (stage === "ready") content = ready(c);
    else if (stage === "break" || stage === "end") content = intervalPage(stage === "end");
    else {
      const items = stage === "scored" ? STUDY.sets[set][c] : STUDY[stage][c];
      content = trialView(c, items[index], stage, index, feedback);
    }
  }
  app.innerHTML = header(session && !["break", "end"].includes(session.stage)) + content;
  started = timingAnswer() ? performance.now() : null;
}
function timingAnswer() {
  return ["practice", "scored"].includes(session?.stage) && session.feedback === null;
}
function advance() {
  if (!session) return;
  const s = session;
  const [c] = phase();
  switch (s.stage) {
    case "intro": s.stage = "worked"; break;
    case "worked":
      if (++s.index === STUDY.worked[c].length) { s.index = 0; s.stage = "practice"; }
      break;
    case "practice":
      if (s.feedback === null) return;
      s.feedback = null;
      if (++s.index === STUDY.practice[c].length) { s.index = 0; s.stage = "ready"; }
      break;
    case "ready":
      s.stage = "scored";
      s.index = s.rows.filter(r => r.attempt === s.attempt && r.condition === c && r.phase === "scored").length;
      s.elapsed = s.scoredElapsed || 0;
      delete s.scoredElapsed;
      break;
    case "break": s.block = 1; s.stage = "intro"; break;
    default: return;
  }
  save();
  render();
}
function choose(answer) {
  const clicked = performance.now();
  if (!session || tourIndex >= 0) return;
  const {stage, index} = session;
  if (!["practice", "scored"].includes(stage) || session.feedback !== null) return;
  const [c, set] = phase();
  if (!(c === "A" ? ["1", "2", "3", "4"] : ["Same", "Different"]).includes(answer)) return;
  const t = (stage === "practice" ? STUDY.practice : STUDY.sets[set])[c][index];
  const seconds = (session.elapsed + Math.max(0, clicked - started)) / 1000;
  session.rows.push({attempt: session.attempt, phase: stage, order: session.order, condition: c, trial: index + 1,
    clips_shown: [t.target, ...t.examples].join(" "), answer,
    correct: Number(answer === correctAnswer(c, t)), seconds: Number(seconds.toFixed(3))});
  session.elapsed = 0;
  if (stage === "practice") session.feedback = answer;
  else if (++session.index === 24) {
    session.index = 0;
    session.stage = session.block === 0 ? "break" : "end";
  }
  save();
  render();
  if (["break", "end"].includes(session.stage)) sendComplete();
}
function completed(s) {
  const blocks = new Map();
  for (const row of s.rows) {
    const key = row.attempt + "/" + row.condition;
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(row);
  }
  return [...blocks].filter(([, rows]) => rows.filter(r => r.phase === "scored").length === 24);
}
function deliveryText() {
  if (!SHEET_URL) return "Automatic sending is off. Please download your results file.";
  const blocks = completed(session);
  if (blocks.every(([key]) => session.sent[key])) return "Results submitted";
  if (blocks.some(([key]) => errors.has(session.id + "/" + key))) {
    return "Sending failed, please download your results file " + btn("Send again", "send", true);
  }
  return "Sending results…";
}
function showDelivery() {
  const el = document.getElementById("delivery");
  if (el && tourIndex < 0 && session) el.innerHTML = deliveryText();
}
async function sendComplete() {
  if (!SHEET_URL || session?.verifiedSheet !== SHEET_URL || tourIndex >= 0) return;
  const s = session;
  await Promise.all(completed(s).map(async ([key, rows]) => {
    const tag = s.id + "/" + key;
    if (s.sent[key] || pending.has(tag)) return;
    pending.add(tag);
    errors.delete(tag);
    showDelivery();
    try {
      await fetch(SHEET_URL, {method: "POST", mode: "no-cors", headers: {"Content-Type": "text/plain"},
        body: JSON.stringify({annotator: s.id, code: s.studyCode, rows})});
      if (session?.id === s.id) session.sent[key] = true;
      const latest = restore(s.id);
      if (latest) { latest.sent[key] = true; store(prefix + s.id, JSON.stringify(latest)); }
    } catch { errors.add(tag); }
    finally { pending.delete(tag); showDelivery(); }
  }));
}
function download() {
  if (!session || tourIndex >= 0) return;
  const cols = ["annotator", "attempt", "phase", "order", "condition", "trial", "clips_shown", "answer", "correct", "seconds"];
  const lines = session.rows.map(r => [session.id, ...cols.slice(1).map(col => r[col])].join(","));
  const blob = new Blob([[cols.join(","), ...lines, ""].join("\r\n")], {type: "text/csv;charset=utf-8"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "results_" + session.id + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const tourSteps = [
  ["welcome", "#id-form", "Enter the number your teacher gives you. Then choose Start study."],
  ["intro", "#instructions", "Read how the method works. You will see worked examples and answer five required practice questions."],
  ["A", "#target", "This is the target. Watch its hand shapes and movements."],
  ["A", "#examples", "Compare the target with these four sentence examples. All videos repeat."],
  ["A", "#answer-" + correctAnswer("A", STUDY.worked.A[0]), "Click the matching sentence. The demo selects it for you."],
  ["A", "#progress", "This tells you which trial you are on. Each method has 24 real trials."],
  ["B", "#example", "In Method B, watch the example on the left."],
  ["B", "#target", "Compare it with the target on the right."],
  ["B", "#choices", "Choose Same or Different. The demo selects Same for this pair."],
  ["break", "#interval-title", "Rest between methods. Continue when you feel ready."],
  ["end", "#delivery", "The app sends each finished method automatically when connected. Check the message here."],
  ["end", ".panel [data-act=download]", "Download the CSV as a backup. Give it to your teacher if sending fails."],
  ["ready", "#exit-demo", "You are ready. Return to the welcome page to start the real study."]
];
function beginDemo() {
  if (session) return;
  tourIndex = 0;
  renderDemo();
}
function stopAuto() { clearInterval(autoTimer); autoTimer = null; }
function exitDemo() {
  stopAuto();
  tourIndex = -1;
  app.inert = false;
  tour.hidden = true;
  tour.innerHTML = "";
  render();
}
function tourMove(delta) {
  if (tourIndex < 0) return;
  tourIndex = Math.max(0, tourIndex + delta);
  if (tourIndex >= tourSteps.length) return exitDemo();
  if (tourIndex === tourSteps.length - 1) stopAuto();
  renderDemo();
}
function placeCallout() {
  if (tourIndex < 0) return;
  const focus = app.querySelector(".highlight").getBoundingClientRect();
  const tip = tour.querySelector(".callout");
  const box = tip.getBoundingClientRect();
  const margin = 10, gap = 16;
  const clamp = (n, max) => Math.max(margin, Math.min(n, max - margin));
  const midX = focus.left + focus.width / 2, midY = focus.top + focus.height / 2;
  let left = clamp(midX - box.width / 2, innerWidth - box.width);
  let top = clamp(midY - box.height / 2, innerHeight - box.height);
  let direction;
  if (innerHeight - focus.bottom >= box.height + gap + margin) {
    top = focus.bottom + gap; direction = "up";
  } else if (focus.top >= box.height + gap + margin) {
    top = focus.top - box.height - gap; direction = "down";
  } else if (focus.left > innerWidth - focus.right) {
    left = clamp(focus.left - box.width - gap, innerWidth - box.width); direction = "right";
  } else {
    left = clamp(focus.right + gap, innerWidth - box.width); direction = "left";
  }
  tip.style.left = left + "px";
  tip.style.top = top + "px";
  const arrow = tip.querySelector(".arrow");
  arrow.textContent = {up: "▲", down: "▼", left: "◀", right: "▶"}[direction];
  const vertical = ["up", "down"].includes(direction);
  arrow.style.left = (vertical ? clamp(midX - left - 10, box.width - 20) : direction === "left" ? -19 : box.width - 4) + "px";
  arrow.style.top = (vertical ? direction === "up" ? -21 : box.height - 6 : clamp(midY - top - 12, box.height - 24)) + "px";
}
function renderDemo() {
  const [screen, selector, text] = tourSteps[tourIndex];
  let content;
  if (screen === "A" || screen === "B") content = trialView(screen, STUDY.worked[screen][0], "scored", 0, null);
  else if (screen === "welcome") content = welcome();
  else if (screen === "intro") content = instructions("A");
  else if (screen === "ready") content = '<section class="panel"><h1>Ready to start?</h1><p id="exit-demo">Return to the welcome page and enter your participant ID.</p></section>';
  else content = intervalPage(screen === "end", true);
  app.innerHTML = header(["intro", "A", "B"].includes(screen)) + content;
  app.inert = true;
  if (screen === "welcome") app.querySelector("#pid").value = "101";
  app.querySelector(selector).classList.add("highlight");
  if (tourIndex === 4 || tourIndex === 8) {
    const answer = correctAnswer(screen, STUDY.worked[screen][0]);
    const button = app.querySelector("#answer-" + answer);
    button.classList.add("selected");
    button.insertAdjacentHTML("beforeend", '<span class="caption demo-selection">Selected</span>');
  }
  tour.hidden = false;
  const last = tourIndex === tourSteps.length - 1;
  tour.innerHTML = `<div class="callout" role="dialog" aria-label="Guided demo"><span class="arrow" aria-hidden="true"></span>
    <strong>Demo · ${tourIndex + 1} of ${tourSteps.length}</strong><p>${text}</p><div class="actions">
    <button data-act="back" class="secondary" ${tourIndex === 0 ? "disabled" : ""}>Back</button>
    ${btn(last ? "Return to welcome" : "Next", "forward")}
    ${last ? "" : btn(autoTimer ? "Pause" : "Auto-play", "auto", true)}
    ${btn("Skip demo", "skip", true)}</div></div>`;
  placeCallout();
}
tour.addEventListener("click", e => {
  const act = e.target.closest("button")?.dataset.act;
  if (act === "skip") exitDemo();
  else if (act === "forward" || act === "back") tourMove(act === "forward" ? 1 : -1);
  else if (act === "auto") {
    if (autoTimer) stopAuto(); else autoTimer = setInterval(() => tourMove(1), 5000);
    renderDemo();
  }
});
window.addEventListener("resize", placeCallout);
window.addEventListener("scroll", placeCallout, {passive: true});
app.addEventListener("input", e => {
  if (tourIndex < 0 && e.target.id === "pid") {
    e.target.form.elements.restart.hidden = !restore(e.target.value.trim());
  }
});
app.addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target;
  if (tourIndex >= 0 || form.id !== "id-form" || form.inert) return;
  const id = form.elements.participant.value.trim();
  const restart = e.submitter?.name === "restart";
  const code = form.elements.code.value.trim();
  if (SHEET_URL) {
    const status = form.querySelector("#code-status");
    status.hidden = false;
    status.textContent = "Checking study code…";
    form.inert = true;
    try {
      const response = await fetch(SHEET_URL + "?check=" + encodeURIComponent(code));
      if (!response.ok) throw Error();
      const reply = (await response.text()).trim();
      if (reply === "bad") {
        status.textContent = "This study code is not correct. Please check it with your teacher.";
        return;
      }
      if (reply !== "ok") throw Error();
    } catch {
      status.textContent = "Cannot check the study code right now. Check your internet connection and try again.";
      return;
    } finally {
      form.inert = false;
    }
    if (!form.isConnected) return;
    status.hidden = true;
  }
  start(id, restart, code);
});
app.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b || b.disabled || tourIndex >= 0) return;
  if (b.dataset.answer) choose(b.dataset.answer);
  else if (b.dataset.act === "next") advance();
  else if (b.dataset.act === "download") download();
  else if (b.dataset.act === "send") sendComplete();
  else if (b.dataset.act === "demo") beginDemo();
  else if (b.dataset.act === "restart" && ["break", "end"].includes(session?.stage)) start(session.id, true);
  else if (b.dataset.act === "welcome") {
    session = null; store(activeKey, ""); render();
  }
});
window.addEventListener("pagehide", () => {
  if (timingAnswer() && started !== null) {
    session.elapsed += Math.max(0, performance.now() - started);
    started = null;
    save();
  }
});
window.addEventListener("pageshow", () => {
  if (timingAnswer() && started === null) started = performance.now();
});
session = restore(read(activeKey) || "");
if (session && SHEET_URL && session.verifiedSheet !== SHEET_URL) session = null;
render();
if (session && ["break", "end"].includes(session.stage)) sendComplete();
