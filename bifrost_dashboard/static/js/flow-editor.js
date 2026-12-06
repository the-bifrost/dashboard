/**
 * Bifrost Flow Engine v2 — Editor Visual Leve (HTML + SVG + JS puro, zero build Node)
 * Suporta os 9 nós oficiais da Dispatcher v2.0.0:
 * input, filter, switch, throttle, debounce, transform, timer, debug, output
 */
(function () {
  const POS_STORAGE_KEY = "bifrost.flow_positions.v2";
  const NODE_W = 184;
  const NODE_H = 66;

  const NODE_SPECS = {
    input: {
      label: "Input",
      icon: "mdi-import",
      color: "#3498DB",
      hasIn: false,
      hasOut: true,
      defaultConfig: { device_id: "sensor_01" },
    },
    filter: {
      label: "Filter",
      icon: "mdi-filter-outline",
      color: "#F59E0B",
      hasIn: true,
      hasOut: true,
      defaultConfig: { field: "temp", op: "gt", value: 28 },
    },
    switch: {
      label: "Switch",
      icon: "mdi-source-branch",
      color: "#F97316",
      hasIn: true,
      hasOut: true,
      defaultConfig: {
        field: "temp",
        cases: [
          { op: "gte", value: 30, branch: "alto" },
          { op: "lt", value: 30, branch: "normal" },
        ],
        default_branch: "default",
        match_all: false,
      },
    },
    throttle: {
      label: "Throttle",
      icon: "mdi-speedometer-slow",
      color: "#EC4899",
      hasIn: true,
      hasOut: true,
      defaultConfig: { interval_seconds: 5, key_field: "" },
    },
    debounce: {
      label: "Debounce",
      icon: "mdi-timer-sand",
      color: "#F43F5E",
      hasIn: true,
      hasOut: true,
      defaultConfig: { interval_seconds: 2, key_field: "" },
    },
    transform: {
      label: "Transform",
      icon: "mdi-function-variant",
      color: "#9B59B6",
      hasIn: true,
      hasOut: true,
      defaultConfig: { set: { status: "alerta" }, expressions: { temp_f: "temp * 1.8 + 32" } },
    },
    timer: {
      label: "Timer",
      icon: "mdi-clock-outline",
      color: "#06B6D4",
      hasIn: false,
      hasOut: true,
      defaultConfig: { interval_seconds: 30, src: "timer_heartbeat", payload: { ping: true } },
    },
    debug: {
      label: "Debug",
      icon: "mdi-bug-outline",
      color: "#818CF8",
      hasIn: true,
      hasOut: true,
      defaultConfig: {},
    },
    output: {
      label: "Output",
      icon: "mdi-export",
      color: "#10B981",
      hasIn: true,
      hasOut: false,
      defaultConfig: { device_id: "atuador_01" },
    },
  };

  const DEFAULT_SAMPLE_DOC = {
    flows: [
      {
        id: "alerta_temperatura",
        name: "Alerta de Temperatura",
        enabled: true,
        nodes: [
          { id: "in_sensor", type: "input", config: { device_id: "sensor_estufa" } },
          { id: "flt_quente", type: "filter", config: { field: "temp", op: "gt", value: 28 } },
          {
            id: "tr_alerta",
            type: "transform",
            config: { set: { cmd: "ligar_exaustor" }, expressions: { temp_f: "temp * 1.8 + 32" } },
          },
          { id: "dbg_1", type: "debug", config: {} },
          { id: "out_rele", type: "output", config: { device_id: "rele_exaustor" } },
        ],
        wires: [
          { from: "in_sensor", to: "flt_quente" },
          { from: "flt_quente", to: "tr_alerta" },
          { from: "tr_alerta", to: "dbg_1" },
          { from: "tr_alerta", to: "out_rele" },
        ],
      },
    ],
  };

  const ed = {
    doc: structuredClone(DEFAULT_SAMPLE_DOC),
    activeFlowId: "alerta_temperatura",
    selectedNodeId: null,
    selectedWireIdx: null,
    connectingFrom: null,
    errorNodeId: null,
    positions: loadPositions(),
    debugLogs: [],
    drag: null,
    view: { scale: 1, tx: 0, ty: 0 },
    initialized: false,
  };

  function escHtml(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function loadPositions() {
    try {
      return JSON.parse(localStorage.getItem(POS_STORAGE_KEY) || "{}") || {};
    } catch {
      return {};
    }
  }

  function savePositions() {
    try {
      localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(ed.positions));
    } catch {
      // noop
    }
  }

  function posKey(flowId, nodeId) {
    return `${flowId}::${nodeId}`;
  }

  function getActiveFlow() {
    return ed.doc.flows.find((f) => f.id === ed.activeFlowId) || ed.doc.flows[0] || null;
  }

  function ensurePositionsForFlow(flow) {
    if (!flow) return;
    const missing = flow.nodes.filter((n) => !ed.positions[posKey(flow.id, n.id)]);
    if (missing.length === flow.nodes.length && flow.nodes.length > 0) {
      computeAutoLayout(flow);
    } else {
      missing.forEach((n, idx) => {
        ed.positions[posKey(flow.id, n.id)] = { x: 60 + (idx % 3) * 250, y: 60 + Math.floor(idx / 3) * 120 };
      });
      savePositions();
    }
  }

  function computeAutoLayout(flow) {
    if (!flow) return;
    const inDeg = new Map(flow.nodes.map((n) => [n.id, 0]));
    const adj = new Map(flow.nodes.map((n) => [n.id, []]));
    flow.wires.forEach((w) => {
      if (adj.has(w.from) && inDeg.has(w.to)) {
        adj.get(w.from).push(w.to);
        inDeg.set(w.to, (inDeg.get(w.to) || 0) + 1);
      }
    });

    const level = new Map();
    const queue = [];
    flow.nodes.forEach((n) => {
      if ((inDeg.get(n.id) || 0) === 0) {
        level.set(n.id, 0);
        queue.push(n.id);
      }
    });

    while (queue.length) {
      const curr = queue.shift();
      const currLv = level.get(curr) || 0;
      (adj.get(curr) || []).forEach((nxt) => {
        const nextLv = Math.max(level.get(nxt) || 0, currLv + 1);
        level.set(nxt, nextLv);
        if (!queue.includes(nxt) && nextLv < flow.nodes.length + 2) {
          queue.push(nxt);
        }
      });
    }

    const columns = new Map();
    flow.nodes.forEach((n) => {
      const col = level.has(n.id) ? level.get(n.id) : 0;
      if (!columns.has(col)) columns.set(col, []);
      columns.get(col).push(n.id);
    });

    Array.from(columns.keys())
      .sort((a, b) => a - b)
      .forEach((col, cIdx) => {
        const ids = columns.get(col);
        ids.forEach((id, rIdx) => {
          ed.positions[posKey(flow.id, id)] = {
            x: 24 + cIdx * 214,
            y: 36 + rIdx * 108,
          };
        });
      });

    savePositions();
  }

  function applyStageTransform() {
    const stage = document.getElementById("flow-stage");
    if (!stage) return;
    stage.style.transform = `translate(${ed.view.tx}px, ${ed.view.ty}px) scale(${ed.view.scale})`;
  }

  function fitToView() {
    const canvas = document.getElementById("flow-canvas");
    const flow = getActiveFlow();
    if (!canvas || !flow || !flow.nodes.length) {
      ed.view = { scale: 1, tx: 0, ty: 0 };
      applyStageTransform();
      return;
    }

    const cw = canvas.clientWidth || 740;
    const ch = canvas.clientHeight || 500;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    flow.nodes.forEach((n) => {
      const p = ed.positions[posKey(flow.id, n.id)] || { x: 24, y: 36 };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + NODE_W);
      maxY = Math.max(maxY, p.y + NODE_H);
    });

    const pad = 28;
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const scaleX = (cw - pad * 2) / contentW;
    const scaleY = (ch - pad * 2) / contentH;
    const scale = Math.max(0.55, Math.min(1, scaleX, scaleY));

    const scaledW = contentW * scale;
    const scaledH = contentH * scale;
    const tx = Math.round((cw - scaledW) / 2 - minX * scale);
    const ty = Math.round(Math.max(pad, (ch - scaledH) / 2) - minY * scale);

    ed.view = { scale: Number(scale.toFixed(3)), tx, ty };
    applyStageTransform();
  }

  function normalizeDoc(raw) {
    if (!raw || typeof raw !== "object") return structuredClone(DEFAULT_SAMPLE_DOC);
    if (Array.isArray(raw.flows) && raw.flows.length > 0) {
      return {
        flows: raw.flows.map((f) => ({
          id: f.id || "flow_1",
          name: f.name || f.id || "Flow",
          enabled: f.enabled !== false,
          nodes: Array.isArray(f.nodes) ? f.nodes : [],
          wires: Array.isArray(f.wires) ? f.wires : [],
        })),
      };
    }
    if (Array.isArray(raw.nodes) || Array.isArray(raw.wires)) {
      return {
        flows: [
          {
            id: "default",
            name: "Default",
            enabled: true,
            nodes: raw.nodes || [],
            wires: raw.wires || [],
          },
        ],
      };
    }
    return structuredClone(DEFAULT_SAMPLE_DOC);
  }

  async function init() {
    renderPalette();
    bindCanvasPointerEvents();

    if (window.BifrostAPI?.waitReady) {
      await window.BifrostAPI.waitReady();
    }

    if (window.BifrostAPI?.status?.online) {
      await reloadFromDispatcher({ silent: true });
    } else {
      ensurePositionsForFlow(getActiveFlow());
      renderAll();
      requestAnimationFrame(() => fitToView());
    }
    renderDebugLogs();
  }

  async function reloadFromDispatcher({ silent = false } = {}) {
    if (!window.BifrostAPI?.status?.online) {
      if (!silent) window.BifrostApp?.toast("Dispatcher offline. Usando rascunho local.", "warn");
      return;
    }
    try {
      const raw = await window.BifrostAPI.getAutomations();
      ed.doc = normalizeDoc(raw);
      ed.activeFlowId = ed.doc.flows[0]?.id || "";
      ed.selectedNodeId = null;
      ed.selectedWireIdx = null;
      ed.connectingFrom = null;
      clearError();
      ensurePositionsForFlow(getActiveFlow());
      renderAll();
      requestAnimationFrame(() => fitToView());
      if (!silent) window.BifrostApp?.toast("Flows carregados da Dispatcher.", "ok");
    } catch (err) {
      if (!silent) window.BifrostApp?.toast(`Erro ao carregar /automations: ${err.message}`, "err");
    }
  }

  async function saveToDispatcher() {
    clearError();
    if (!window.BifrostAPI?.status?.online) {
      window.BifrostApp?.toast("Dispatcher offline. Conecte-se antes de salvar.", "warn");
      return;
    }

    const payload = {
      flows: ed.doc.flows.map((f) => ({
        id: f.id,
        name: f.name,
        enabled: Boolean(f.enabled),
        nodes: f.nodes.map((n) => ({ id: n.id, type: n.type, config: n.config || {} })),
        wires: f.wires.map((w) => {
          const out = { from: w.from, to: w.to };
          if (w.branch) out.branch = w.branch;
          return out;
        }),
      })),
    };

    try {
      await window.BifrostAPI.saveAutomations(payload);
      window.BifrostApp?.toast("Automações validadas e recarregadas com hot-reload!", "ok");
    } catch (err) {
      if (err.status === 422) {
        showError(err.message);
        window.BifrostApp?.toast("Flow rejeitado pela validação (HTTP 422).", "err");
      } else {
        window.BifrostApp?.toast(`Falha ao salvar automações: ${err.message}`, "err");
      }
    }
  }

  function showError(detail) {
    const banner = document.getElementById("flow-error-banner");
    const detailEl = document.getElementById("flow-error-detail");
    if (banner && detailEl) {
      detailEl.textContent = detail;
      banner.classList.remove("hidden");
    }
    // Tenta destacar o nó citado na mensagem de erro (ex: nó 'flt_1')
    const match = String(detail).match(/n[oó]\s+'([^']+)'/i);
    ed.errorNodeId = match ? match[1] : null;
    renderCanvas();
  }

  function clearError() {
    ed.errorNodeId = null;
    const banner = document.getElementById("flow-error-banner");
    if (banner) banner.classList.add("hidden");
  }

  function renderPalette() {
    const container = document.getElementById("flow-palette");
    if (!container) return;
    container.innerHTML = Object.entries(NODE_SPECS)
      .map(
        ([type, spec]) => `
        <button
          type="button"
          onclick="BifrostFlowEditor.addNode('${type}')"
          class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-bf-canvas/85 border border-white/10 hover:border-white/30 text-slate-200 flex items-center gap-1.5 transition-colors"
          title="Adicionar nó ${spec.label}"
        >
          <i class="mdi ${spec.icon} text-sm" style="color:${spec.color}"></i>
          <span>${spec.label}</span>
        </button>
      `
      )
      .join("");
  }

  function renderAll() {
    renderFlowHeader();
    renderCanvas();
    renderInspector();
  }

  function renderFlowHeader() {
    const sel = document.getElementById("flow-selector");
    const nameIn = document.getElementById("flow-name-input");
    const toggle = document.getElementById("flow-enabled-toggle");
    const toggleLbl = document.getElementById("flow-enabled-label");
    const flow = getActiveFlow();

    if (sel) {
      sel.innerHTML = ed.doc.flows
        .map(
          (f) =>
            `<option value="${escHtml(f.id)}" ${f.id === flow?.id ? "selected" : ""}>${f.enabled ? "● " : "○ "}${escHtml(f.name)} (${f.nodes.length})</option>`
        )
        .join("");
    }
    if (nameIn && flow) nameIn.value = flow.name;
    if (toggle && flow) toggle.checked = Boolean(flow.enabled);
    if (toggleLbl && flow) toggleLbl.textContent = flow.enabled ? "Ativo" : "Pausado";
  }

  function selectFlow(flowId) {
    ed.activeFlowId = flowId;
    ed.selectedNodeId = null;
    ed.selectedWireIdx = null;
    ed.connectingFrom = null;
    ensurePositionsForFlow(getActiveFlow());
    renderAll();
    requestAnimationFrame(() => fitToView());
    renderDebugLogs();
  }

  function renameActiveFlow(newName) {
    const flow = getActiveFlow();
    if (!flow) return;
    flow.name = newName || flow.id;
    renderFlowHeader();
  }

  function toggleActiveFlow(enabled) {
    const flow = getActiveFlow();
    if (!flow) return;
    flow.enabled = Boolean(enabled);
    renderFlowHeader();
  }

  function createFlow() {
    const idx = ed.doc.flows.length + 1;
    let id = `flow_${idx}`;
    while (ed.doc.flows.some((f) => f.id === id)) {
      id = `flow_${Date.now().toString(36).slice(-4)}`;
    }
    ed.doc.flows.push({
      id,
      name: `Novo Flow ${idx}`,
      enabled: true,
      nodes: [],
      wires: [],
    });
    ed.activeFlowId = id;
    ed.selectedNodeId = null;
    ed.selectedWireIdx = null;
    renderAll();
  }

  function deleteActiveFlow() {
    if (ed.doc.flows.length <= 1) {
      window.BifrostApp?.toast("Mantenha ao menos um flow no documento.", "warn");
      return;
    }
    const flow = getActiveFlow();
    if (!flow || !window.confirm(`Excluir o flow '${flow.name}'?`)) return;
    ed.doc.flows = ed.doc.flows.filter((f) => f.id !== flow.id);
    ed.activeFlowId = ed.doc.flows[0].id;
    ed.selectedNodeId = null;
    ed.selectedWireIdx = null;
    renderAll();
  }

  function addNode(type) {
    const flow = getActiveFlow();
    const spec = NODE_SPECS[type];
    if (!flow || !spec) return;

    let n = flow.nodes.filter((x) => x.type === type).length + 1;
    let id = `${type}_${n}`;
    while (flow.nodes.some((x) => x.id === id)) {
      n += 1;
      id = `${type}_${n}`;
    }

    flow.nodes.push({
      id,
      type,
      config: structuredClone(spec.defaultConfig),
    });

    const offset = flow.nodes.length * 22;
    ed.positions[posKey(flow.id, id)] = {
      x: 50 + ((offset * 3) % 460),
      y: 50 + ((offset * 2) % 280),
    };
    savePositions();

    ed.selectedNodeId = id;
    ed.selectedWireIdx = null;
    renderAll();
  }

  function deleteNode(nodeId) {
    const flow = getActiveFlow();
    if (!flow) return;
    flow.nodes = flow.nodes.filter((n) => n.id !== nodeId);
    flow.wires = flow.wires.filter((w) => w.from !== nodeId && w.to !== nodeId);
    if (ed.selectedNodeId === nodeId) ed.selectedNodeId = null;
    if (ed.connectingFrom === nodeId) ed.connectingFrom = null;
    renderAll();
  }

  function deleteWire(idx) {
    const flow = getActiveFlow();
    if (!flow) return;
    flow.wires.splice(idx, 1);
    ed.selectedWireIdx = null;
    renderAll();
  }

  function autoLayout() {
    const flow = getActiveFlow();
    if (!flow) return;
    computeAutoLayout(flow);
    renderCanvas();
    fitToView();
  }

  function summarizeNodeConfig(node) {
    const c = node.config || {};
    switch (node.type) {
      case "input":
        return c.device_id ? `src = ${c.device_id}` : "qualquer dispositivo";
      case "output":
        return c.device_id ? `dst → ${c.device_id}` : "sem destino";
      case "filter":
        return `${c.field || "?"} ${c.op || "eq"} ${c.value ?? "?"}`;
      case "switch":
        return `${c.field || "?"} (${(c.cases || []).length} casos)`;
      case "throttle":
      case "debounce":
        return `${c.interval_seconds ?? "?"}s${c.key_field ? ` · ${c.key_field}` : ""}`;
      case "timer":
        return `a cada ${c.interval_seconds ?? "?"}s`;
      case "transform": {
        const sCnt = Object.keys(c.set || {}).length;
        const eCnt = Object.keys(c.expressions || {}).length;
        return `${sCnt} set · ${eCnt} expr AST`;
      }
      case "debug":
        return "emite WS /events debug";
      default:
        return "";
    }
  }

  function renderCanvas() {
    const flow = getActiveFlow();
    const nodesLayer = document.getElementById("flow-nodes-layer");
    const svg = document.getElementById("flow-wires-svg");
    const emptyEl = document.getElementById("flow-canvas-empty");
    if (!nodesLayer || !svg || !flow) return;

    if (!flow.nodes.length) {
      nodesLayer.innerHTML = "";
      svg.innerHTML = "";
      if (emptyEl) emptyEl.classList.remove("hidden");
      return;
    }
    if (emptyEl) emptyEl.classList.add("hidden");

    // Render Nodes
    nodesLayer.innerHTML = flow.nodes
      .map((node) => {
        const spec = NODE_SPECS[node.type] || NODE_SPECS.debug;
        const pos = ed.positions[posKey(flow.id, node.id)] || { x: 40, y: 40 };
        const isSel = ed.selectedNodeId === node.id;
        const isErr = ed.errorNodeId === node.id;
        const isConn = ed.connectingFrom === node.id;

        return `
          <div
            class="flow-node pointer-events-auto ${isSel ? "selected" : ""} ${isErr ? "has-error" : ""}"
            data-node-id="${escHtml(node.id)}"
            style="left:${pos.x}px; top:${pos.y}px;"
          >
            ${
              spec.hasIn
                ? `<div class="flow-port flow-port-in" data-port="in" data-node-id="${escHtml(node.id)}" title="Entrada"></div>`
                : ""
            }
            ${
              spec.hasOut
                ? `<div class="flow-port flow-port-out ${isConn ? "connecting" : ""}" data-port="out" data-node-id="${escHtml(node.id)}" title="Saída (clique para conectar)"></div>`
                : ""
            }
            <div class="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 rounded-t-[10px]" style="background: linear-gradient(90deg, ${spec.color}24, transparent);">
              <div class="flex items-center gap-1.5 min-w-0">
                <i class="mdi ${spec.icon} text-sm shrink-0" style="color:${spec.color}"></i>
                <span class="font-mono-tech text-xs font-semibold text-white truncate">${escHtml(node.id)}</span>
              </div>
              <span class="text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-black/30 text-slate-300">${escHtml(node.type)}</span>
            </div>
            <div class="px-3 py-2 text-[11px] font-mono-tech text-slate-300 truncate">
              ${escHtml(summarizeNodeConfig(node))}
            </div>
          </div>
        `;
      })
      .join("");

    renderWiresSvg(flow);
  }

  function renderWiresSvg(flow) {
    const svg = document.getElementById("flow-wires-svg");
    if (!svg || !flow) return;

    const paths = flow.wires
      .map((w, idx) => {
        const p1 = ed.positions[posKey(flow.id, w.from)];
        const p2 = ed.positions[posKey(flow.id, w.to)];
        if (!p1 || !p2) return "";

        const x1 = p1.x + NODE_W;
        const y1 = p1.y + NODE_H / 2;
        const x2 = p2.x;
        const y2 = p2.y + NODE_H / 2;
        const dx = Math.max(48, Math.abs(x2 - x1) * 0.48);
        const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        const selCls = ed.selectedWireIdx === idx ? "selected" : "";

        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const branchBadge = w.branch
          ? `<g transform="translate(${mx},${my})">
               <rect x="-30" y="-10" width="60" height="20" rx="10" fill="#1A2530" stroke="#F97316" stroke-width="1"/>
               <text x="0" y="3.5" text-anchor="middle" fill="#FDBA74" font-size="10" font-family="JetBrains Mono, monospace">${escHtml(w.branch)}</text>
             </g>`
          : "";

        return `
          <g data-wire-idx="${idx}">
            <path d="${d}" stroke="transparent" stroke-width="14" fill="none" class="cursor-pointer" data-wire-idx="${idx}" />
            <path d="${d}" class="flow-wire-path ${selCls}" data-wire-idx="${idx}" />
            ${branchBadge}
          </g>
        `;
      })
      .join("");

    svg.innerHTML = paths;
  }

  function bindCanvasPointerEvents() {
    const canvas = document.getElementById("flow-canvas");
    if (!canvas || canvas.dataset.bound === "true") return;
    canvas.dataset.bound = "true";

    canvas.addEventListener("pointerdown", (evt) => {
      const flow = getActiveFlow();
      if (!flow) return;

      // 1) Clique em porta (in/out)
      const portEl = evt.target.closest(".flow-port");
      if (portEl) {
        evt.stopPropagation();
        const portType = portEl.dataset.port;
        const nodeId = portEl.dataset.nodeId;
        if (portType === "out") {
          ed.connectingFrom = ed.connectingFrom === nodeId ? null : nodeId;
          renderCanvas();
        } else if (portType === "in" && ed.connectingFrom) {
          if (ed.connectingFrom === nodeId) {
            window.BifrostApp?.toast("Auto-conexão (ciclo) não é permitida.", "warn");
          } else {
            const exists = flow.wires.some((w) => w.from === ed.connectingFrom && w.to === nodeId);
            if (!exists) {
              const fromNode = flow.nodes.find((n) => n.id === ed.connectingFrom);
              const newWire = { from: ed.connectingFrom, to: nodeId };
              if (fromNode?.type === "switch") {
                const firstBranch = fromNode.config?.cases?.[0]?.branch || "default";
                newWire.branch = firstBranch;
              }
              flow.wires.push(newWire);
              ed.selectedWireIdx = flow.wires.length - 1;
              ed.selectedNodeId = null;
            }
          }
          ed.connectingFrom = null;
          renderAll();
        }
        return;
      }

      // 2) Clique em wire SVG
      const wireIdxAttr = evt.target?.getAttribute?.("data-wire-idx");
      if (wireIdxAttr !== null && wireIdxAttr !== undefined) {
        evt.stopPropagation();
        ed.selectedWireIdx = Number(wireIdxAttr);
        ed.selectedNodeId = null;
        ed.connectingFrom = null;
        renderAll();
        return;
      }

      // 3) Clique/Drag em nó
      const nodeEl = evt.target.closest(".flow-node");
      if (nodeEl) {
        const nodeId = nodeEl.dataset.nodeId;
        ed.selectedNodeId = nodeId;
        ed.selectedWireIdx = null;
        const pos = ed.positions[posKey(flow.id, nodeId)] || { x: 40, y: 40 };
        ed.drag = {
          nodeId,
          startX: evt.clientX,
          startY: evt.clientY,
          origX: pos.x,
          origY: pos.y,
        };
        renderAll();
        return;
      }

      // 4) Clique no fundo vazio
      ed.selectedNodeId = null;
      ed.selectedWireIdx = null;
      ed.connectingFrom = null;
      renderAll();
    });

    window.addEventListener("pointermove", (evt) => {
      if (!ed.drag) return;
      const flow = getActiveFlow();
      if (!flow) return;
      const s = ed.view.scale || 1;
      const nx = Math.max(12, Math.round(ed.drag.origX + (evt.clientX - ed.drag.startX) / s));
      const ny = Math.max(12, Math.round(ed.drag.origY + (evt.clientY - ed.drag.startY) / s));
      ed.positions[posKey(flow.id, ed.drag.nodeId)] = { x: nx, y: ny };

      const nodeEl = document.querySelector(`.flow-node[data-node-id="${CSS.escape(ed.drag.nodeId)}"]`);
      if (nodeEl) {
        nodeEl.style.left = `${nx}px`;
        nodeEl.style.top = `${ny}px`;
      }
      renderWiresSvg(flow);
    });

    window.addEventListener("pointerup", () => {
      if (ed.drag) {
        ed.drag = null;
        savePositions();
      }
    });
  }

  // --- Inspector de Nó e Wire ---
  function renderInspector() {
    const flow = getActiveFlow();
    const badge = document.getElementById("flow-inspector-badge");
    const body = document.getElementById("flow-inspector-body");
    if (!body || !badge || !flow) return;

    if (ed.selectedWireIdx !== null && flow.wires[ed.selectedWireIdx]) {
      const w = flow.wires[ed.selectedWireIdx];
      badge.textContent = "Conexão (Wire)";
      body.innerHTML = `
        <div class="rounded-xl bg-bf-canvas/80 border border-white/10 p-3 space-y-2">
          <div class="text-[11px] text-slate-400">Origem → Destino</div>
          <div class="font-mono-tech text-xs text-white">${escHtml(w.from)} → ${escHtml(w.to)}</div>
        </div>
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Branch (usado em nós Switch)</label>
          <input
            type="text"
            value="${escHtml(w.branch || "")}"
            placeholder="ex: alto, normal, default"
            oninput="BifrostFlowEditor.updateWireBranch(${ed.selectedWireIdx}, this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
        <button
          type="button"
          onclick="BifrostFlowEditor.deleteWire(${ed.selectedWireIdx})"
          class="bf-btn-danger w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
        >
          <i class="mdi mdi-link-variant-off text-sm"></i>
          Remover Conexão
        </button>
      `;
      return;
    }

    const node = flow.nodes.find((n) => n.id === ed.selectedNodeId);
    if (!node) {
      badge.textContent = "Nenhum selecionado";
      body.innerHTML = `
        <div class="h-full flex flex-col items-center justify-center text-center text-slate-500 px-4">
          <i class="mdi mdi-cursor-default-click-outline text-2xl mb-2 opacity-60"></i>
          <p>Selecione um nó ou uma conexão (wire) no canvas para editar suas propriedades.</p>
        </div>
      `;
      return;
    }

    const spec = NODE_SPECS[node.type] || NODE_SPECS.debug;
    badge.innerHTML = `<span style="color:${spec.color}">${escHtml(node.type.toUpperCase())}</span>`;

    const fieldsHtml = buildNodeFieldsHtml(node);
    body.innerHTML = `
      <div>
        <label class="block text-[11px] text-slate-400 mb-1">ID do Nó</label>
        <input
          type="text"
          value="${escHtml(node.id)}"
          onchange="BifrostFlowEditor.renameNode('${escHtml(node.id)}', this.value)"
          class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
        />
      </div>

      ${fieldsHtml}

      <div class="pt-2 border-t border-white/10">
        <label class="block text-[11px] text-slate-400 mb-1">Config JSON Avançado</label>
        <textarea
          id="insp-raw-config"
          rows="4"
          onchange="BifrostFlowEditor.updateNodeRawConfig('${escHtml(node.id)}', this.value)"
          class="bf-textarea w-full px-2.5 py-2 text-[11px] font-mono-tech"
        >${escHtml(JSON.stringify(node.config || {}, null, 2))}</textarea>
      </div>

      <button
        type="button"
        onclick="BifrostFlowEditor.deleteNode('${escHtml(node.id)}')"
        class="bf-btn-danger w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
      >
        <i class="mdi mdi-trash-can-outline text-sm"></i>
        Excluir Nó
      </button>
    `;
  }

  function buildNodeFieldsHtml(node) {
    const c = node.config || {};
    const id = escHtml(node.id);

    if (node.type === "input" || node.type === "output") {
      return `
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Device ID ${node.type === "input" ? "(vazio = todos)" : "*"}</label>
          <input
            type="text"
            value="${escHtml(c.device_id || "")}"
            oninput="BifrostFlowEditor.setNodeCfg('${id}', 'device_id', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
      `;
    }

    if (node.type === "filter") {
      const ops = ["eq", "neq", "gt", "gte", "lt", "lte"];
      return `
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Campo do Payload (ex: temp ou sensor.temp)</label>
          <input
            type="text"
            value="${escHtml(c.field || "")}"
            oninput="BifrostFlowEditor.setNodeCfg('${id}', 'field', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Operador</label>
            <select onchange="BifrostFlowEditor.setNodeCfg('${id}', 'op', this.value)" class="bf-select w-full px-2.5 py-2 text-xs font-mono-tech">
              ${ops.map((op) => `<option value="${op}" ${c.op === op ? "selected" : ""}>${op}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Valor</label>
            <input
              type="text"
              value="${escHtml(c.value ?? "")}"
              onchange="BifrostFlowEditor.setNodeCfgTyped('${id}', 'value', this.value)"
              class="bf-input w-full px-2.5 py-2 text-xs font-mono-tech"
            />
          </div>
        </div>
      `;
    }

    if (node.type === "throttle" || node.type === "debounce") {
      return `
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Intervalo (segundos > 0) *</label>
          <input
            type="number"
            step="0.1"
            min="0.1"
            value="${escHtml(c.interval_seconds ?? 5)}"
            onchange="BifrostFlowEditor.setNodeCfgNumber('${id}', 'interval_seconds', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Key Field (opcional)</label>
          <input
            type="text"
            value="${escHtml(c.key_field || "")}"
            placeholder="agrupar por campo do payload"
            oninput="BifrostFlowEditor.setNodeCfg('${id}', 'key_field', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
      `;
    }

    if (node.type === "timer") {
      return `
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Intervalo (segundos > 0) *</label>
          <input
            type="number"
            step="1"
            min="1"
            value="${escHtml(c.interval_seconds ?? 30)}"
            onchange="BifrostFlowEditor.setNodeCfgNumber('${id}', 'interval_seconds', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Origem (src)</label>
          <input
            type="text"
            value="${escHtml(c.src || "timer")}"
            oninput="BifrostFlowEditor.setNodeCfg('${id}', 'src', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
      `;
    }

    if (node.type === "switch") {
      return `
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Campo avaliado *</label>
          <input
            type="text"
            value="${escHtml(c.field || "")}"
            oninput="BifrostFlowEditor.setNodeCfg('${id}', 'field', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
        <div>
          <label class="block text-[11px] text-slate-400 mb-1">Default Branch</label>
          <input
            type="text"
            value="${escHtml(c.default_branch || "default")}"
            oninput="BifrostFlowEditor.setNodeCfg('${id}', 'default_branch', this.value)"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech"
          />
        </div>
        <p class="text-[11px] text-slate-500">
          Edite os <span class="font-mono-tech">cases</span> no JSON abaixo e clique nos wires de saída para associar cada <span class="font-mono-tech">branch</span>.
        </p>
      `;
    }

    if (node.type === "transform") {
      return `
        <p class="text-[11px] text-slate-400">
          Use <span class="font-mono-tech text-purple-300">set</span> para atribuições literais ou <span class="font-mono-tech">$campo</span>, e
          <span class="font-mono-tech text-purple-300">expressions</span> para cálculos AST seguros (ex: <span class="font-mono-tech">temp * 1.8 + 32</span>) no JSON abaixo.
        </p>
      `;
    }

    return `<p class="text-[11px] text-slate-400">Este nó envia cópia sanitizada do envelope para o canal <span class="font-mono-tech text-indigo-300">WS debug</span>.</p>`;
  }

  function renameNode(oldId, newId) {
    const flow = getActiveFlow();
    const clean = (newId || "").trim();
    if (!flow || !clean || clean === oldId) return;
    if (flow.nodes.some((n) => n.id === clean)) {
      window.BifrostApp?.toast(`Já existe um nó '${clean}' neste flow.`, "warn");
      renderInspector();
      return;
    }
    const node = flow.nodes.find((n) => n.id === oldId);
    if (!node) return;
    node.id = clean;
    flow.wires.forEach((w) => {
      if (w.from === oldId) w.from = clean;
      if (w.to === oldId) w.to = clean;
    });
    const oldPos = ed.positions[posKey(flow.id, oldId)];
    if (oldPos) {
      ed.positions[posKey(flow.id, clean)] = oldPos;
      delete ed.positions[posKey(flow.id, oldId)];
      savePositions();
    }
    ed.selectedNodeId = clean;
    renderAll();
  }

  function setNodeCfg(nodeId, key, val) {
    const node = getActiveFlow()?.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    node.config = node.config || {};
    node.config[key] = val;
    syncRawTextarea(node);
    renderCanvas();
  }

  function setNodeCfgNumber(nodeId, key, val) {
    const num = Number(val);
    setNodeCfg(nodeId, key, Number.isFinite(num) ? num : val);
  }

  function setNodeCfgTyped(nodeId, key, rawVal) {
    let parsed = rawVal;
    if (rawVal === "true") parsed = true;
    else if (rawVal === "false") parsed = false;
    else if (rawVal !== "" && !Number.isNaN(Number(rawVal))) parsed = Number(rawVal);
    setNodeCfg(nodeId, key, parsed);
  }

  function updateNodeRawConfig(nodeId, rawJson) {
    const node = getActiveFlow()?.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    try {
      const parsed = JSON.parse(rawJson);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("Config deve ser um objeto JSON.");
      }
      node.config = parsed;
      renderCanvas();
    } catch (err) {
      window.BifrostApp?.toast(`JSON de config inválido: ${err.message}`, "err");
    }
  }

  function syncRawTextarea(node) {
    const el = document.getElementById("insp-raw-config");
    if (el) el.value = JSON.stringify(node.config || {}, null, 2);
  }

  function updateWireBranch(idx, branch) {
    const flow = getActiveFlow();
    if (!flow || !flow.wires[idx]) return;
    const clean = branch.trim();
    if (clean) flow.wires[idx].branch = clean;
    else delete flow.wires[idx].branch;
    renderWiresSvg(flow);
  }

  function openJsonModal() {
    const jsonStr = JSON.stringify(ed.doc, null, 2);
    window.BifrostApp?.openModal(
      "Documento de Automações (JSON · Flow Engine v2)",
      `
      <div class="space-y-3">
        <textarea id="flow-doc-json-area" rows="14" class="bf-textarea w-full px-3 py-2 text-xs font-mono-tech">${escHtml(jsonStr)}</textarea>
        <div class="flex justify-between items-center">
          <button type="button" onclick="BifrostApp.copyText(document.getElementById('flow-doc-json-area').value, 'JSON copiado')" class="bf-btn-secondary px-3 py-1.5 rounded-lg text-xs">
            <i class="mdi mdi-content-copy mr-1"></i>Copiar
          </button>
          <div class="flex gap-2">
            <button type="button" onclick="BifrostApp.closeModal()" class="bf-btn-secondary px-3.5 py-1.5 rounded-lg text-xs">Fechar</button>
            <button type="button" onclick="BifrostFlowEditor.applyJsonModal()" class="bf-btn-primary px-4 py-1.5 rounded-lg text-xs">Aplicar JSON</button>
          </div>
        </div>
      </div>
      `
    );
  }

  function applyJsonModal() {
    const raw = document.getElementById("flow-doc-json-area")?.value || "";
    try {
      const parsed = JSON.parse(raw);
      ed.doc = normalizeDoc(parsed);
      ed.activeFlowId = ed.doc.flows[0]?.id || "";
      ed.selectedNodeId = null;
      ed.selectedWireIdx = null;
      ensurePositionsForFlow(getActiveFlow());
      window.BifrostApp?.closeModal();
      renderAll();
      window.BifrostApp?.toast("JSON aplicado ao editor.", "ok");
    } catch (err) {
      window.BifrostApp?.toast(`JSON inválido: ${err.message}`, "err");
    }
  }

  // --- Painel Debug Ao Vivo (WS debug) ---
  function onDebugEvent(data) {
    ed.debugLogs.unshift({
      flow_id: data?.flow_id || "default",
      node_id: data?.node_id || "debug",
      envelope: data?.envelope ?? data,
      ts: data?.ts || Date.now() / 1000,
    });
    if (ed.debugLogs.length > 80) ed.debugLogs.pop();
    renderDebugLogs();
  }

  function renderDebugLogs() {
    const list = document.getElementById("flow-debug-list");
    const count = document.getElementById("flow-debug-count");
    const onlyActive = document.getElementById("flow-debug-only-active")?.checked;
    const activeId = getActiveFlow()?.id;

    const filtered = onlyActive
      ? ed.debugLogs.filter((l) => l.flow_id === activeId)
      : ed.debugLogs;

    if (count) count.textContent = String(filtered.length);
    if (!list) return;

    if (!filtered.length) {
      list.innerHTML = `<p class="text-slate-500">Adicione um nó <span class="text-indigo-300">debug</span> no seu flow para inspecionar payloads ao vivo aqui.</p>`;
      return;
    }

    list.innerHTML = filtered
      .map((item) => {
        const d = new Date(item.ts > 1e12 ? item.ts : item.ts * 1000);
        const hhmmss = Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString("pt-BR", { hour12: false });
        return `
          <div class="flex items-start gap-2 border-b border-white/5 pb-1.5">
            <span class="text-slate-500 shrink-0 tabular-nums">${escHtml(hhmmss)}</span>
            <span class="px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 shrink-0">${escHtml(item.flow_id)}:${escHtml(item.node_id)}</span>
            <span class="text-slate-200 break-all">${escHtml(JSON.stringify(item.envelope))}</span>
          </div>
        `;
      })
      .join("");
  }

  function clearDebugLogs() {
    ed.debugLogs = [];
    renderDebugLogs();
  }

  window.BifrostFlowEditor = {
    init,
    reloadFromDispatcher,
    saveToDispatcher,
    clearError,
    selectFlow,
    renameActiveFlow,
    toggleActiveFlow,
    createFlow,
    deleteActiveFlow,
    addNode,
    deleteNode,
    deleteWire,
    autoLayout,
    fitToView,
    renameNode,
    setNodeCfg,
    setNodeCfgNumber,
    setNodeCfgTyped,
    updateNodeRawConfig,
    updateWireBranch,
    openJsonModal,
    applyJsonModal,
    onDebugEvent,
    renderDebugLogs,
    clearDebugLogs,
  };
})();
