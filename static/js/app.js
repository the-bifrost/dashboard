/* Bifrost Flow — editor visual de automações para o Dispatcher.
 * Lê /api/devices e /api/automations, edita o fluxo com Drawflow e salva de volta
 * via POST /api/automations no formato esperado pelo Flow Engine:
 *   { nodes: [{ id, type, config, x, y }], wires: [{ from, to }] }
 */
(() => {
  "use strict";

  // ---------- Definição dos tipos de nó (espelha dispatcher/engine/nodes.py) ----------
  const OPS = { eq: "=", neq: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

  const NODE_TYPES = {
    input: {
      label: "Entrada", icon: "→", color: "var(--node-input)", inputs: 0, outputs: 1,
      desc: "Mensagens de um dispositivo",
      summary: (c) => c.device_id ? `de ${c.device_id}` : "",
    },
    filter: {
      label: "Filtro", icon: "∿", color: "var(--node-filter)", inputs: 1, outputs: 1,
      desc: "Deixa passar por condição",
      summary: (c) => c.field ? `${c.field} ${OPS[c.op] || c.op || "="} ${c.value ?? ""}` : "",
    },
    transform: {
      label: "Transformar", icon: "ƒ", color: "var(--node-transform)", inputs: 1, outputs: 1,
      desc: "Altera o payload",
      summary: (c) => { const n = Object.keys(c.set || {}).length; return n ? `${n} campo(s)` : ""; },
    },
    output: {
      label: "Saída", icon: "←", color: "var(--node-output)", inputs: 1, outputs: 0,
      desc: "Envia a um dispositivo",
      summary: (c) => c.device_id ? `para ${c.device_id}` : "",
    },
    debug: {
      label: "Debug", icon: "🐞", color: "var(--node-debug)", inputs: 1, outputs: 1,
      desc: "Registra a mensagem",
      summary: () => "loga no console",
    },
  };

  // ---------- Estado ----------
  let editor;
  let devices = [];                 // [{id, protocol, config}]
  const deviceProto = new Map();    // id -> protocol
  let dispatcherUrl = "";

  // ---------- Helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));

  function coerce(v) {
    if (typeof v !== "string") return v;
    const t = v.trim();
    if (t === "") return "";
    if (t === "true") return true;
    if (t === "false") return false;
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    return v;
  }

  let toastT;
  function toast(msg, kind = "ok") {
    const t = $("#toast");
    t.textContent = msg;
    t.className = `toast show ${kind}`;
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.className = "toast"), 2600);
  }

  function setStatus(on, label) {
    const s = $("#status");
    s.className = `status ${on ? "status--on" : "status--off"}`;
    s.querySelector(".status-label").textContent = label;
  }

  // ---------- HTML do nó no canvas ----------
  function nodeHtml(type, config) {
    const def = NODE_TYPES[type];
    const sum = def.summary(config || {});
    return `<div class="df-node" style="--c:${def.color}">
      <div class="df-node-head">
        <span class="df-ico">${def.icon}</span>
        <span class="df-title">${esc(def.label)}</span>
      </div>
      <div class="df-sub ${sum ? "" : "empty"}">${esc(sum || "não configurado")}</div>
    </div>`;
  }

  function refreshNodeBody(id) {
    const node = editor.getNodeFromId(id);
    if (!node) return;
    const def = NODE_TYPES[node.data.type];
    const sum = def.summary(node.data.config || {});
    const subEl = document.querySelector(`#node-${id} .df-sub`);
    if (subEl) { subEl.textContent = sum || "não configurado"; subEl.classList.toggle("empty", !sum); }
  }

  // ---------- Paleta ----------
  function buildPalette() {
    const box = $("#palette");
    box.innerHTML = "";
    for (const [type, def] of Object.entries(NODE_TYPES)) {
      const item = el("div", "palette-item");
      item.style.setProperty("--c", def.color);
      item.draggable = true;
      item.innerHTML = `<span class="palette-ico">${def.icon}</span>
        <span class="palette-meta"><span class="palette-name">${def.label}</span>
        <span class="palette-desc">${def.desc}</span></span>`;
      item.addEventListener("dragstart", (e) => e.dataTransfer.setData("node", type));
      box.appendChild(item);
    }
  }

  // ---------- Drag & drop no canvas ----------
  function setupDnD() {
    const canvas = $("#drawflow");
    canvas.addEventListener("dragover", (e) => e.preventDefault());
    canvas.addEventListener("drop", (e) => {
      e.preventDefault();
      const type = e.dataTransfer.getData("node");
      if (!NODE_TYPES[type]) return;
      const rect = editor.precanvas.getBoundingClientRect();
      const z = editor.zoom;
      const x = (e.clientX - rect.x) / z;
      const y = (e.clientY - rect.y) / z;
      addNode(type, {}, x, y);
    });
  }

  function addNode(type, config, x, y) {
    const def = NODE_TYPES[type];
    const id = editor.addNode(type, def.inputs, def.outputs, x, y, type,
      { type, config: config || {} }, nodeHtml(type, config));
    updateEmptyHint();
    return id;
  }

  function updateEmptyHint() {
    const count = Object.keys(editor.export().drawflow.Home.data).length;
    $("#empty-hint").classList.toggle("hidden", count > 0);
  }

  // ---------- Inspector ----------
  function deviceField(label, hint, value, onChange) {
    const f = el("div", "field");
    f.appendChild(el("label", null, label));
    const input = el("input");
    input.setAttribute("list", "device-list");
    input.placeholder = "id do dispositivo";
    input.value = value || "";
    const badge = el("span", "proto-badge");
    const updBadge = () => {
      const p = deviceProto.get(input.value.trim());
      badge.style.display = p ? "inline-flex" : "none";
      badge.textContent = p ? `protocolo: ${p}` : "";
    };
    input.addEventListener("input", () => { onChange(input.value.trim()); updBadge(); });
    updBadge();
    f.appendChild(input);
    f.appendChild(badge);
    if (hint) f.appendChild(el("div", "field-hint", hint));
    return f;
  }

  function textField(label, hint, value, placeholder, onChange) {
    const f = el("div", "field");
    f.appendChild(el("label", null, label));
    const input = el("input");
    input.value = value ?? "";
    if (placeholder) input.placeholder = placeholder;
    input.addEventListener("input", () => onChange(input.value));
    f.appendChild(input);
    if (hint) f.appendChild(el("div", "field-hint", hint));
    return f;
  }

  function selectField(label, value, options, onChange) {
    const f = el("div", "field");
    f.appendChild(el("label", null, label));
    const sel = el("select");
    for (const [val, txt] of options) {
      const o = el("option", null, txt); o.value = val;
      if (val === value) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => onChange(sel.value));
    f.appendChild(sel);
    return f;
  }

  function kvField(config, onChange) {
    const f = el("div", "field");
    f.appendChild(el("label", null, "Campos a definir"));
    const rows = el("div", "kv-rows");
    const set = config.set || (config.set = {});
    const render = () => {
      rows.innerHTML = "";
      for (const [k, v] of Object.entries(set)) addRow(k, v);
      const add = el("button", "btn-add", "+ adicionar campo");
      add.addEventListener("click", () => { set[""] = ""; onChange(); render(); });
      rows.appendChild(add);
    };
    const addRow = (k, v) => {
      const row = el("div", "kv-row");
      const ik = el("input"); ik.value = k; ik.placeholder = "chave";
      const iv = el("input"); iv.value = (typeof v === "object" ? JSON.stringify(v) : v); iv.placeholder = "valor ou $caminho";
      const rm = el("button", "btn-x", "×");
      ik.addEventListener("change", () => { const nv = set[k]; delete set[k]; set[ik.value] = nv; onChange(); });
      iv.addEventListener("input", () => { set[ik.value] = iv.value; onChange(); });
      rm.addEventListener("click", () => { delete set[ik.value]; onChange(); render(); });
      row.append(ik, iv, rm);
      rows.appendChild(row);
    };
    render();
    f.appendChild(rows);
    f.appendChild(el("div", "field-hint", "Use <b>$caminho</b> (ex: $temperatura) para copiar do payload original."));
    return f;
  }

  function renderInspector(id) {
    const insp = $("#inspector");
    insp.innerHTML = "";
    if (id == null) { insp.appendChild(el("div", "inspector-empty", "Selecione um nó para editar suas propriedades.")); return; }
    const node = editor.getNodeFromId(id);
    if (!node) return;
    const type = node.data.type;
    const def = NODE_TYPES[type];
    const config = node.data.config || (node.data.config = {});
    const commit = () => { editor.updateNodeDataFromId(id, { type, config }); refreshNodeBody(id); };

    const head = el("div", "insp-head");
    head.innerHTML = `<span class="df-ico" style="--c:${def.color}">${def.icon}</span>
      <span><div class="insp-head-title">${def.label}</div><div class="insp-head-type">tipo: ${type} · id: n${id}</div></span>`;
    insp.appendChild(head);

    if (type === "input") {
      insp.appendChild(deviceField("Dispositivo de origem", "De qual dispositivo este fluxo escuta mensagens.",
        config.device_id, (v) => { config.device_id = v; commit(); }));
    } else if (type === "output") {
      insp.appendChild(deviceField("Dispositivo de destino", "Para onde os dados são enviados. O protocolo é o do dispositivo.",
        config.device_id, (v) => { config.device_id = v; commit(); }));
    } else if (type === "filter") {
      insp.appendChild(textField("Campo", "Campo do payload (aceita ponto: sensor.temp).", config.field, "temperature",
        (v) => { config.field = v; commit(); }));
      insp.appendChild(selectField("Operador", config.op || "gt",
        [["eq", "= igual"], ["neq", "≠ diferente"], ["gt", "> maior"], ["gte", "≥ maior ou igual"], ["lt", "< menor"], ["lte", "≤ menor ou igual"]],
        (v) => { config.op = v; commit(); }));
      insp.appendChild(textField("Valor", "Números e true/false são convertidos automaticamente.", config.value, "30",
        (v) => { config.value = coerce(v); commit(); }));
    } else if (type === "transform") {
      insp.appendChild(kvField(config, () => {
        // normaliza tipos dos valores no commit
        for (const k of Object.keys(config.set)) {
          const val = config.set[k];
          config.set[k] = (typeof val === "string" && val.startsWith("$")) ? val : coerce(val);
        }
        commit();
      }));
    } else if (type === "debug") {
      insp.appendChild(el("div", "inspector-empty", "Este nó apenas registra a mensagem que passa por ele, sem alterá-la. Útil para depurar o fluxo."));
    }

    const actions = el("div", "insp-actions");
    const del = el("button", "btn-danger", "Remover nó");
    del.addEventListener("click", () => { editor.removeNodeId("node-" + id); renderInspector(null); updateEmptyHint(); });
    actions.appendChild(del);
    insp.appendChild(actions);
  }

  // ---------- Conversão Drawflow <-> Flow Engine ----------
  function toFlow() {
    const data = editor.export().drawflow.Home.data;
    const nodes = [], wires = [];
    for (const [id, node] of Object.entries(data)) {
      nodes.push({ id: "n" + id, type: node.data.type, config: node.data.config || {},
        x: Math.round(node.pos_x), y: Math.round(node.pos_y) });
      for (const out of Object.values(node.outputs || {})) {
        for (const conn of out.connections || []) wires.push({ from: "n" + id, to: "n" + conn.node });
      }
    }
    return { nodes, wires };
  }

  function loadFlow(flow) {
    editor.clear();
    const idMap = {};
    let gx = 80, gy = 80;
    for (const n of flow.nodes || []) {
      const def = NODE_TYPES[n.type];
      if (!def) continue;
      const x = Number.isFinite(n.x) ? n.x : (gx += 0, gx);
      const y = Number.isFinite(n.y) ? n.y : gy;
      const newId = editor.addNode(n.type, def.inputs, def.outputs, x, y, n.type,
        { type: n.type, config: n.config || {} }, nodeHtml(n.type, n.config || {}));
      idMap[n.id] = newId;
      if (!Number.isFinite(n.x)) { gx += 230; if (gx > 700) { gx = 80; gy += 150; } }
    }
    for (const w of flow.wires || []) {
      const a = idMap[w.from], b = idMap[w.to];
      if (a == null || b == null) continue;
      try { editor.addConnection(a, b, "output_1", "input_1"); } catch (_) {}
    }
    updateEmptyHint();
  }

  // ---------- API ----------
  async function loadDevices() {
    try {
      const r = await fetch("/api/devices");
      if (!r.ok) throw new Error();
      devices = await r.json();
      deviceProto.clear();
      const dl = $("#device-list") || el("datalist"); dl.id = "device-list"; dl.innerHTML = "";
      for (const d of devices) {
        deviceProto.set(d.id, d.protocol);
        const o = el("option"); o.value = d.id; o.label = `${d.protocol}`; dl.appendChild(o);
      }
      if (!dl.parentNode) document.body.appendChild(dl);
    } catch { devices = []; }
  }

  async function loadAutomations() {
    try {
      const r = await fetch("/api/automations");
      if (!r.ok) throw new Error();
      const flow = await r.json();
      loadFlow(flow);
      setStatus(true, "conectado");
      return true;
    } catch {
      setStatus(false, "dispatcher offline");
      updateEmptyHint();
      return false;
    }
  }

  async function save() {
    const flow = toFlow();
    try {
      const r = await fetch("/api/automations", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(flow),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setStatus(true, "conectado");
      toast(`Fluxo aplicado: ${flow.nodes.length} nó(s), ${flow.wires.length} conexão(ões).`, "ok");
    } catch (e) {
      setStatus(false, "dispatcher offline");
      toast("Não foi possível salvar — Dispatcher inacessível.", "err");
    }
  }

  // ---------- WebSocket ao vivo ----------
  function pulseDevice(devId) {
    if (!devId) return;
    const data = editor.export().drawflow.Home.data;
    for (const [id, node] of Object.entries(data)) {
      if (node.data.config && node.data.config.device_id === devId) {
        const dom = document.getElementById("node-" + id);
        if (dom) { dom.classList.remove("df-pulse"); void dom.offsetWidth; dom.classList.add("df-pulse"); }
      }
    }
  }

  function connectWs() {
    if (!dispatcherUrl) return;
    let ws;
    const url = dispatcherUrl.replace(/^http/, "ws") + "/events";
    try { ws = new WebSocket(url); } catch { return; }
    ws.onopen = () => setStatus(true, "ao vivo");
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const d = msg.data || {};
        const devId = d.device_id || (d.envelope && d.envelope.src) || (d.src);
        pulseDevice(devId);
      } catch (_) {}
    };
    ws.onclose = () => { setStatus(false, "reconectando…"); setTimeout(connectWs, 3000); };
    ws.onerror = () => ws.close();
  }

  // ---------- Init ----------
  async function init() {
    editor = new Drawflow($("#drawflow"));
    editor.reroute = true;
    editor.start();
    editor.on("nodeSelected", (id) => renderInspector(id));
    editor.on("nodeUnselected", () => renderInspector(null));
    editor.on("nodeRemoved", () => updateEmptyHint());

    buildPalette();
    setupDnD();
    renderInspector(null);

    $("#btn-save").addEventListener("click", save);
    $("#btn-reload").addEventListener("click", async () => { await loadDevices(); await loadAutomations(); toast("Recarregado do Dispatcher.", "ok"); });
    $("#btn-clear").addEventListener("click", () => { editor.clear(); renderInspector(null); updateEmptyHint(); });

    try { const m = await fetch("/api/meta").then((r) => r.json()); dispatcherUrl = m.dispatcher || ""; } catch (_) {}

    await loadDevices();
    await loadAutomations();
    connectWs();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
