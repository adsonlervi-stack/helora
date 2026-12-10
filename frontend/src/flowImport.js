// Importa fluxos de outras plataformas para o formato do Helora.
//
// Aceita:
//  - Export "fluxo" (schemaVersion 1) da plataforma anterior: { fluxo: { name, definition: { nodes, edges } } }
//    nós: start, businessHours, options, content, action (+ alguns tipos comuns: question/input, condition, delay/wait, end)
//    arestas: { source, target, sourceHandle }
//  - Fluxo do próprio Helora: { graph: { nodes, edges } } ou { nodes, edges } com edges { from, port, to }
//
// Devolve { name, graph, queues, warnings }. `queues` lista as filas da outra plataforma usadas em
// "transferir" (para a pessoa escolher o setor do Helora de cada uma antes de salvar).

const rid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

function isHeloraGraph(g) {
  return g && Array.isArray(g.nodes) && Array.isArray(g.edges) && g.nodes.some((n) => n.type === "trigger");
}

export function parseFlowFile(json) {
  if (json?.graph && isHeloraGraph(json.graph)) return { name: json.name || "Fluxo importado", graph: json.graph, queues: [], warnings: [] };
  if (isHeloraGraph(json)) return { name: json.name || "Fluxo importado", graph: { nodes: json.nodes, edges: json.edges }, queues: [], warnings: [] };
  const src = json?.fluxo || json?.flow || json;
  const def = src?.definition || src;
  if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.edges)) throw new Error("Arquivo não reconhecido. Envie o .json exportado do fluxo.");
  return convertForeign(String(src.name || "Fluxo importado").trim(), def);
}

// ---------- horário ----------
function convertHours(d, warnings, label) {
  const days = Array.isArray(d.days) ? d.days : [];
  const enabled = days.map((x, i) => ({ ...x, i })).filter((x) => x.enabled && x.intervals?.length);
  const out = { days: enabled.map((x) => x.i), start: "08:00", end: "18:00", breakStart: "", breakEnd: "", holidays: [], timezone: d.timezone || "America/Sao_Paulo" };
  if (!enabled.length) { warnings.push(`${label}: nenhum dia de atendimento ligado.`); return out; }
  // Usa o horário mais comum entre os dias ligados
  const key = (x) => JSON.stringify(x.intervals.map((v) => [v.from, v.to]));
  const count = new Map();
  enabled.forEach((x) => count.set(key(x), (count.get(key(x)) || 0) + 1));
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const iv = JSON.parse(top).sort((a, b) => a[0].localeCompare(b[0]));
  out.start = iv[0][0];
  out.end = iv[iv.length - 1][1];
  if (iv.length >= 2) { out.breakStart = iv[0][1]; out.breakEnd = iv[1][0]; }
  if (iv.length > 2) warnings.push(`${label}: tinha ${iv.length} intervalos no dia; ficou com a primeira pausa (${out.breakStart}–${out.breakEnd}).`);
  if (count.size > 1) warnings.push(`${label}: dias com horários diferentes; usei o horário mais comum (${out.start}–${out.end}). Confira.`);
  out.holidays = (d.holidays || []).filter((h) => /^\d{2}-\d{2}$/.test(h));
  return out;
}

const textOfItem = (it) => {
  if (!it) return "";
  if (it.kind === "text" || typeof it.text === "string") return it.text || "";
  if (it.caption) return it.caption;
  return "";
};

// ---------- conversão ----------
function convertForeign(name, def) {
  const warnings = [];
  const nodes = [];
  const edges = [];
  const queues = new Map(); // queueId -> { id, hint }
  // Cada nó de origem vira 1+ nós no Helora: entrada (recebe as setas) e saída (de onde saem)
  const entry = new Map();
  const exitOf = new Map(); // srcId -> helora node id that owns the source's ports
  const typeOf = new Map(def.nodes.map((n) => [n.id, n.type]));

  const xs = def.nodes.map((n) => n.position?.x || 0), ys = def.nodes.map((n) => n.position?.y || 0);
  const minX = Math.min(0, ...xs), minY = Math.min(0, ...ys);
  const pos = (n, k = 0) => ({ x: Math.round((n.position?.x || 0) - minX + 40), y: Math.round((n.position?.y || 0) - minY + 40 + k * 150) });

  const add = (node) => { nodes.push(node); return node.id; };
  const chain = (ids) => { for (let i = 0; i < ids.length - 1; i++) edges.push({ id: rid("e"), from: ids[i], port: "out", to: ids[i + 1] }); };

  for (const n of def.nodes) {
    const d = n.data || {};
    const label = `Bloco "${n.type}"`;
    switch (n.type) {
      case "start": {
        const id = add({ id: "trigger", type: "trigger", ...pos(n), data: {} });
        entry.set(n.id, id); exitOf.set(n.id, id);
        break;
      }
      case "businessHours": case "hours": {
        const id = add({ id: rid("hours"), type: "hours", ...pos(n), data: convertHours(d, warnings, "Horário") });
        entry.set(n.id, id); exitOf.set(n.id, id);
        break;
      }
      case "options": case "menu": {
        const opts = (d.options || []).map((o) => ({ id: String(o.id), label: o.label || o.text || "Opção" }));
        const id = add({ id: rid("options"), type: "options", ...pos(n), data: {
          text: String(d.text || "Escolha uma opção:").replace(/\s+$/, ""),
          options: opts,
          invalidText: d.invalidText || "Opção inválida. Responda com o número:",
          maxRetries: d.maxRetries ?? 2
        } });
        entry.set(n.id, id); exitOf.set(n.id, id);
        break;
      }
      case "content": case "message": case "text": {
        const items = Array.isArray(d.items) ? d.items : [{ kind: "text", text: d.text || "" }];
        const ids = [];
        items.forEach((it, k) => {
          const t = textOfItem(it);
          if (!t && it.kind && it.kind !== "text") warnings.push(`Mensagem com ${it.kind} (arquivo/mídia) não foi importada; adicione no Helora.`);
          if (!t) return;
          ids.push(add({ id: rid("message"), type: "message", ...pos(n, k), data: { text: t } }));
        });
        if (!ids.length) ids.push(add({ id: rid("message"), type: "message", ...pos(n), data: { text: "" } }));
        chain(ids);
        entry.set(n.id, ids[0]); exitOf.set(n.id, ids[ids.length - 1]);
        break;
      }
      case "question": case "input": case "collect": {
        const id = add({ id: rid("question"), type: "question", ...pos(n), data: {
          text: d.text || d.question || "", variable: d.variable || d.field || "resposta", validation: "text",
          invalidText: "Não entendi. Pode responder de novo?"
        } });
        entry.set(n.id, id); exitOf.set(n.id, id);
        break;
      }
      case "delay": case "wait": {
        const secs = d.seconds ?? (d.ms ? Math.round(d.ms / 1000) : d.delay ?? 5);
        const id = add({ id: rid("wait"), type: "wait", ...pos(n), data: { seconds: Number(secs) || 5 } });
        entry.set(n.id, id); exitOf.set(n.id, id);
        break;
      }
      case "end": case "finish": {
        const id = add({ id: rid("end"), type: "end", ...pos(n), data: { text: d.text || "" } });
        entry.set(n.id, id); exitOf.set(n.id, id);
        break;
      }
      case "action": {
        const steps = Array.isArray(d.steps) ? d.steps : [d];
        const ids = [];
        steps.forEach((st, k) => {
          const kind = st.kind || st.type || st.action;
          let data = null;
          if (/transfer.*queue|queue|transfer$|department|setor/i.test(kind || "")) {
            const q = String(st.queueId ?? st.departmentId ?? "");
            if (q && !queues.has(q)) queues.set(q, { id: q, hint: new Set() });
            data = { action: "transfer", text: st.text || "", departmentId: "", __queueId: q };
          } else if (/user|agent|assign/i.test(kind || "")) {
            data = { action: "assign", text: st.text || "", agentId: "" };
            warnings.push("Transferência para atendente específico: escolha o atendente no bloco de Ação.");
          } else if (/tag|label|etiqueta/i.test(kind || "")) {
            data = { action: "label", text: "", labelId: "" };
            warnings.push(`Etiqueta "${st.tagName || st.label || st.tagId || ""}": escolha a etiqueta no bloco de Ação.`);
          } else if (/close|finish|end|encerr/i.test(kind || "")) {
            data = { action: "close", text: st.text || "" };
          } else {
            warnings.push(`Ação "${kind}" não existe no Helora e foi ignorada.`);
            return;
          }
          ids.push(add({ id: rid("action"), type: "action", ...pos(n, k), data }));
        });
        if (!ids.length) ids.push(add({ id: rid("action"), type: "action", ...pos(n), data: { action: "transfer", text: "", departmentId: "" } }));
        chain(ids);
        entry.set(n.id, ids[0]); exitOf.set(n.id, ids[ids.length - 1]);
        break;
      }
      default: {
        warnings.push(`${label} não existe no Helora; virou uma mensagem para você revisar.`);
        const id = add({ id: rid("message"), type: "message", ...pos(n), data: { text: d.text || `[Revisar: bloco "${n.type}" importado]` } });
        entry.set(n.id, id); exitOf.set(n.id, id);
      }
    }
  }

  if (!nodes.some((n) => n.type === "trigger")) {
    nodes.unshift({ id: "trigger", type: "trigger", x: 40, y: 40, data: {} });
    warnings.push("O arquivo não tinha bloco de início; criei um. Ligue-o ao primeiro bloco.");
  }

  // Setas: converte a "alça" de saída de cada tipo para a porta do Helora
  const used = new Set();
  for (const e of def.edges) {
    const from = exitOf.get(e.source), to = entry.get(e.target);
    if (!from || !to) continue;
    const st = typeOf.get(e.source);
    let port = "out";
    const h = e.sourceHandle;
    if (st === "businessHours" || st === "hours") port = h === "open" ? "open" : "closed"; // feriado = fechado
    else if (st === "options" || st === "menu") port = h && /invalid|fallback|timeout|default/i.test(h) ? "invalid" : String(h);
    const key = `${from}|${port}`;
    if (used.has(key)) continue; // uma saída só leva a um lugar
    used.add(key);
    edges.push({ id: rid("e"), from, port, to });
  }

  // Dica para cada fila: o caminho do menu que leva até ela (ex.: "Comercial")
  const optLabel = new Map();
  for (const n of nodes) if (n.type === "options") for (const o of n.data.options) optLabel.set(`${n.id}|${o.id}`, o.label);
  const incoming = (id) => edges.filter((e) => e.to === id);
  for (const n of nodes) {
    if (n.type !== "action" || !n.data.__queueId) continue;
    const seen = new Set(); const stack = [n.id];
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur)) continue; seen.add(cur);
      for (const e of incoming(cur)) {
        const lbl = optLabel.get(`${e.from}|${e.port}`);
        if (lbl) queues.get(n.data.__queueId)?.hint.add(lbl); else stack.push(e.from);
      }
    }
    // Caminho do "fechado" logo na entrada (fora do horário)
    if (!queues.get(n.data.__queueId)?.hint.size) queues.get(n.data.__queueId)?.hint.add("fora do horário");
  }

  return {
    name,
    graph: { nodes, edges },
    queues: [...queues.values()].map((q) => ({ id: q.id, hint: [...q.hint].join(", ") })),
    warnings: [...new Set(warnings)]
  };
}

/** Aplica o setor escolhido para cada fila e limpa os campos temporários. */
export function applyQueueMap(graph, map, departments = []) {
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (n.type !== "action" || n.data?.__queueId === undefined) return n;
      const { __queueId, ...data } = n.data;
      const dep = departments.find((d) => d.id === map[__queueId]);
      return { ...n, data: { ...data, departmentId: dep?.id || "", departmentName: dep?.name || undefined } };
    })
  };
}
