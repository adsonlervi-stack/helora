// Metas de vendas: configuração (Config > Metas) e cartões de progresso (Início).
// O resultado vem sozinho do CRM (negócios ganhos, valor e quantidade); lançamento manual só complementa.
import React, { useEffect, useMemo, useState } from "react";
import HeloraMascot from "./HeloraMascot.jsx";
import { celebrate } from "./MascotMoments.jsx";
import { Target, Plus, Trash2, Pencil, Trophy } from "lucide-react";
import { crm, getTeam } from "../api.js";
import { askConfirm } from "../dialogs.js";
import { Sheet } from "./ui.jsx";

const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const PERIODS = { month: "Mês atual", quarter: "Trimestre atual", year: "Ano atual", custom: "Personalizado" };
const dBR = (iso) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });
const brDay = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); // AAAA-MM-DD no horário de Brasília
const rangeText = (g) => `${dBR(g.start)} a ${dBR(g.end)}`;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Atalhos de datas no cadastro da meta. */
const QUICK = [
  ["Este mês", () => { const n = new Date(); return [new Date(n.getFullYear(), n.getMonth(), 1), new Date(n.getFullYear(), n.getMonth() + 1, 0)]; }],
  ["Próximo mês", () => { const n = new Date(); return [new Date(n.getFullYear(), n.getMonth() + 1, 1), new Date(n.getFullYear(), n.getMonth() + 2, 0)]; }],
  ["Este trimestre", () => { const n = new Date(), q = Math.floor(n.getMonth() / 3) * 3; return [new Date(n.getFullYear(), q, 1), new Date(n.getFullYear(), q + 3, 0)]; }],
  ["Este ano", () => { const y = new Date().getFullYear(); return [new Date(y, 0, 1), new Date(y, 11, 31)]; }]
];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const pct = (a, b) => (b > 0 ? Math.min(999, Math.round((a / b) * 100)) : 0);
const errText = (e) => e?.response?.data?.error || e?.message || "Erro";

function Bar({ label, done, target, projected, fmt, timePct }) {
  if (!target) return null;
  const p = pct(done, target);
  const ok = projected >= target;
  return (
    <div className="goal-bar">
      <div className="goal-bar-top"><span>{label}</span><strong>{fmt(done)} <small>de {fmt(target)}</small></strong></div>
      <div className="goal-track"><i style={{ width: Math.min(100, p) + "%" }} /><b style={{ left: Math.min(100, timePct) + "%" }} title="Onde deveria estar hoje" /></div>
      <div className="goal-bar-foot">
        <span className={p >= 100 ? "goal-ok" : ""}>{p}%{p < 100 ? ` · faltam ${fmt(target - done)}` : " · meta batida!"}</span>
        {p < 100 && timePct > 0 && timePct < 100 && <span className={ok ? "goal-ok" : "goal-warn"}>No ritmo atual: {fmt(projected)}</span>}
      </div>
    </div>
  );
}

export function GoalCard({ g, filters }) {
  const [open, setOpen] = useState(false);
  const deals = g.deals || [];
  return (
    <div className="goal-card">
      {filters && <div className={`goal-filters ${filters.none ? "warn" : ""}`}>{filters.text}</div>}
      <div className="goal-head"><Target size={16} /><strong>{g.name}</strong><span className="goal-days">{g.status === "future" ? `Começa em ${dBR(g.start)}` : g.status === "ended" ? "Encerrada" : `${g.daysLeft} dia(s) restantes`}</span></div>
      <Bar label="Valor vendido" done={g.value} target={g.targetValue} projected={g.projectedValue} fmt={brl} timePct={g.timePct} />
      <Bar label="Vendas" done={g.count} target={g.targetCount} projected={g.projectedCount} fmt={(n) => String(n)} timePct={g.timePct} />
      {(g.pipeCount > 0 || g.pipeValue > 0) && (
        <div className="goal-pipe" title="Negócios abertos no CRM com este filtro. Ainda não contam na meta.">
          <div className="goal-bar-top"><span>Em prospecção</span><strong>{g.targetValue ? brl(g.pipeValue) : g.pipeCount} <small>{g.targetValue ? `· ${g.pipeCount} negócio(s)` : "negócio(s)"}</small></strong></div>
          <div className="goal-track pipe"><i style={{ width: Math.min(100, g.targetValue ? pct(g.pipeValue, Math.max(1, g.targetValue - g.value)) : pct(g.pipeCount, Math.max(1, g.targetCount - g.count))) + "%" }} /></div>
          <div className="goal-bar-foot"><span>{(g.targetValue ? g.pipeValue >= g.targetValue - g.value : g.pipeCount >= g.targetCount - g.count) ? "Não conta na meta · se fechar tudo, bate" : "Não conta na meta · mesmo fechando tudo, ainda falta"}</span></div>
        </div>
      )}
      <button type="button" className="goal-deals-btn" onClick={() => setOpen((v) => !v)}>{open ? "Ocultar vendas" : `Ver vendas desta meta (${deals.length + (g.entries?.length || 0)})`}</button>
      {open && (
        <div className="goal-deals">
          {!deals.length && !g.entries?.length && <small>Nenhuma venda ganha neste período.</small>}
          {deals.map((d) => (
            <div key={d.id}><span><strong>{d.name}{d.company ? <small style={{ fontWeight: 400 }}> · {d.company}</small> : null}</strong><small>{new Date(d.wonAt).toLocaleDateString("pt-BR")}{d.owner ? ` · ${d.owner}` : ""}</small></span><b>{brl(d.value)}</b></div>
          ))}
          {(g.entries || []).map((e) => (
            <div key={e.id}><span><strong>Lançamento manual</strong>{e.note ? ` · ${e.note}` : ""}<small>{new Date(e.date + "T12:00:00").toLocaleDateString("pt-BR")} · {e.count} venda(s)</small></span><b>{brl(e.value)}</b></div>
          ))}
        </div>
      )}
      {g.ranking?.length > 1 && (
        <div className="goal-rank">
          {g.ranking.slice(0, 5).map((r, i) => (
            <div key={r.ownerId || i}>{i === 0 ? <Trophy size={13} /> : <span className="goal-pos">{i + 1}</span>}<span>{r.name}</span><small>{r.count} · {brl(r.value)}</small></div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Resumo compacto no Início (só leitura); clique leva ao Painel > Metas. Some se não houver metas. */
export function GoalsWidget({ onOpen }) {
  const [list, setList] = useState(null);
  useEffect(() => { crm.goalsProgress().then(setList).catch(() => setList([])); }, []);
  const act = (list || []).filter((g) => !g.status || g.status === "active");
  if (!act.length) return null;
  const open = () => { try { localStorage.setItem("helora:dash-sub", "metas"); } catch {} onOpen?.(); };
  return (
    <>
      <div className="home2-label home-goals-head"><span>Metas em andamento</span><button onClick={open}>Ver todas</button></div>
      <div className="home-goals">
        {act.slice(0, 8).map((g) => {
          const byValue = g.targetValue > 0;
          const done = byValue ? g.value : g.count, target = byValue ? g.targetValue : g.targetCount;
          const p = target ? Math.round((done / target) * 100) : 0;
          const proj = byValue ? g.projectedValue : g.projectedCount;
          const st = p >= 100 ? "ok" : proj >= target ? "ok" : "warn";
          return (
            <button key={g.id} className="home-goal" onClick={open}>
              <div className="home-goal-top"><span className="home-goal-name">{g.name}</span><b className={`home-goal-pct ${p >= 100 ? "ok" : ""}`}>{p}%</b></div>
              <div className="home-goal-track"><i style={{ width: Math.min(100, p) + "%" }} /></div>
              <div className="home-goal-foot">
                <span>{byValue ? brl(done) : `${done} vendas`} <small>de {byValue ? brl(target) : target}</small></span>
                <span className={`home-goal-dot ${st}`}>{p >= 100 ? "Batida" : st === "ok" ? "No ritmo" : "Abaixo do ritmo"}</span>
              </div>
            </button>
          );
        })}
      </div>
    </>
  );
}

const many = (g, k) => (g[k + "s"]?.length ? g[k + "s"] : g[k] ? [g[k]] : []);

function Pick({ label, empty, items, value = [], onChange, none }) {
  return (
    <div className="goals-prods">
      <span>{label} <small>{value.length ? `${value.length} selecionado(s)` : empty}</small></span>
      <div>{items.length ? items.map((p) => { const on = value.includes(p.id); return <button type="button" key={p.id} className={on ? "on" : ""} onClick={() => onChange(on ? value.filter((x) => x !== p.id) : [...value, p.id])}>{p.name}</button>; }) : <small>{none || "Nada cadastrado."}</small>}</div>
    </div>
  );
}

const empty = { name: "", period: "custom", start: "", end: "", ownerIds: [], pipelineIds: [], tagIds: [], productIds: [], targetValue: "", targetCount: "" };

/** Config > Metas */
export function GoalsTab({ canManage = true }) {
  const [progress, setProgress] = useState([]);
  const [team, setTeam] = useState([]);
  const [pipes, setPipes] = useState([]);
  const [tags, setTags] = useState([]);
  const [products, setProducts] = useState([]);
  const [form, setForm] = useState(null);
  const [entry, setEntry] = useState(null);
  const [err, setErr] = useState("");
  const load = () => crm.goalsProgress().then((l) => {
    setProgress(l);
    // Meta batida: o mascote comemora uma vez por meta
    for (const g of l || []) {
      const t = Number(g.targetValue) > 0 ? Number(g.value) >= Number(g.targetValue) : Number(g.targetCount) > 0 && Number(g.count) >= Number(g.targetCount);
      const k = `helora:goal-hit:${g.id}`;
      let seen = null; try { seen = localStorage.getItem(k); } catch {}
      if (t && !seen) { try { localStorage.setItem(k, "1"); } catch {} celebrate("Meta batida!", g.name); break; }
    }
  }).catch((e) => setErr(errText(e)));
  useEffect(() => {
    load();
    getTeam().then((t) => setTeam(Array.isArray(t) ? t : t?.members || [])).catch(() => {});
    crm.pipelines().then(setPipes).catch(() => {});
    crm.tags().then(setTags).catch(() => {});
    crm.products().then((p) => setProducts(Array.isArray(p) ? p : [])).catch(() => {});
  }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const save = async () => {
    if (!form.name.trim()) return setErr("Dê um nome à meta.");
    if (!form.start || !form.end) return setErr("Informe a data de início e a data de fim da meta.");
    if (form.end < form.start) return setErr("A data de fim não pode ser antes da data de início.");
    if (!Number(form.targetValue) && !Number(form.targetCount)) return setErr("Informe a meta em valor, em quantidade ou nos dois.");
    const body = { ...form, period: "custom" };
    try { form.id ? await crm.updateGoal(form.id, body) : await crm.createGoal(body); setForm(null); setErr(""); load(); } catch (e) { setErr(errText(e)); }
  };
  const remove = async (g) => { if (await askConfirm(`Excluir a meta "${g.name}"?`)) { await crm.deleteGoal(g.id); load(); } };
  const addEntry = async () => {
    try { await crm.addGoalEntry(entry.goal.id, { value: Number(String(entry.value).replace(",", ".")) || 0, count: Number(entry.count) || 0, note: entry.note, date: entry.date }); setEntry(null); load(); } catch (e) { setErr(errText(e)); }
  };
  // Filtros do painel de metas: mês (metas que passam pelo mês), situação, vendedor, produto e funil
  const [fMonth, setFMonth] = useState(() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}`; });
  const [fStatus, setFStatus] = useState("");
  const [openId, setOpenId] = useState(null);
  const [fOwner, setFOwner] = useState("");
  const [fProd, setFProd] = useState("");
  const [fPipe, setFPipe] = useState("");
  const monthOpts = useMemo(() => {
    const set = new Set();
    for (const g of progress) { const a = new Date(g.start), b = new Date(g.end); for (let d = new Date(a.getFullYear(), a.getMonth(), 1); d <= b && set.size < 60; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }
    if (fMonth) set.add(fMonth);
    return [...set].sort().reverse();
  }, [progress]);
  const shown = progress.filter((g) => {
    if (fMonth) { const [y, m] = fMonth.split("-").map(Number); const ms = new Date(y, m - 1, 1), me = new Date(y, m, 0, 23, 59, 59); if (new Date(g.end) < ms || new Date(g.start) > me) return false; }
    if (fStatus && (g.status || "active") !== fStatus) return false;
    if (fOwner && !many(g, "ownerId").includes(fOwner)) return false;
    if (fProd && !many(g, "productId").includes(fProd)) return false;
    if (fPipe && !many(g, "pipelineId").includes(fPipe)) return false;
    return true;
  });
  const nameOf = (id) => team.find((m) => m.id === id)?.name;
  const filtersOf = (g) => {
    const names = (k, list) => many(g, k).map((id) => list.find((x) => x.id === id)?.name).filter(Boolean).join(", ");
    const parts = [names("productId", products), many(g, "pipelineId").length && `Funil ${names("pipelineId", pipes)}`, many(g, "tagId").length && `Etiqueta ${names("tagId", tags)}`].filter(Boolean);
    return parts.length ? { text: "Conta só: " + parts.join(" · ") } : { none: true, text: "Sem filtro: conta todas as vendas ganhas" + (many(g, "ownerId").length ? " do(s) vendedor(es)" : " da empresa") + ". Edite para escolher o produto." };
  };

  const newGoal = () => { setErr(""); const [a, b] = QUICK[0][1](); setForm({ ...empty, start: ymd(a), end: ymd(b) }); };
  return (
    <div className="goals-tab">
      {canManage && <p className="goals-intro">O resultado é calculado sozinho a partir dos negócios <strong>ganhos</strong> no CRM (valor e quantidade, pela data em que foram ganhos). Use “Lançar resultado” só para vendas feitas fora do CRM.</p>}
      {err && <div className="admin-feedback error">{err}</div>}
      <div className="goals-top">
        {progress.length > 0 && (
        <div className="goals-filterbar">
          <label>Mês<select value={fMonth} onChange={(e) => setFMonth(e.target.value)}><option value="">Todos os meses</option>{monthOpts.map((m) => <option key={m} value={m}>{MONTHS[Number(m.slice(5)) - 1]} de {m.slice(0, 4)}</option>)}</select></label>
          <label>Situação<select value={fStatus} onChange={(e) => setFStatus(e.target.value)}><option value="">Todas as situações</option><option value="active">Em andamento</option><option value="future">Futuras</option><option value="ended">Encerradas</option></select></label>
          {canManage && team.length > 0 && <label>Vendedor<select value={fOwner} onChange={(e) => setFOwner(e.target.value)}><option value="">Todos os vendedores</option>{team.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}</select></label>}
          {products.length > 0 && <label>Produto<select value={fProd} onChange={(e) => setFProd(e.target.value)}><option value="">Todos os produtos</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          {pipes.length > 1 && <label>Funil<select value={fPipe} onChange={(e) => setFPipe(e.target.value)}><option value="">Todos os funis</option>{pipes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          {(fMonth || fStatus || fOwner || fProd || fPipe) && <button className="goals-clear" onClick={() => { setFMonth(""); setFStatus(""); setFOwner(""); setFProd(""); setFPipe(""); }}>Limpar filtros</button>}
        </div>
      )}

        {canManage && progress.length > 0 && <button className="goals-btn" onClick={() => newGoal()}><Plus size={15} /> Nova meta</button>}
      </div>

      {form && (
        <Sheet title={form.id ? "Editar meta" : "Nova meta"} onClose={() => setForm(null)} width={620}
          footer={<div className="goals-actions"><button className="goals-btn ghost" onClick={() => setForm(null)}>Cancelar</button><button className="goals-btn" onClick={save}>Salvar</button></div>}>
        <div className="goals-form">
          {err && <div className="admin-feedback error">{err}</div>}
          <label>Nome<input value={form.name} onChange={set("name")} placeholder="Ex.: Vendas de novembro" /></label>
          <div className="goals-row">
            <label>Data de início<input type="date" value={form.start || ""} onChange={set("start")} /></label>
            <label>Data de fim<input type="date" value={form.end || ""} min={form.start || undefined} onChange={set("end")} /></label>
          </div>
          <div className="goals-quick">{QUICK.map(([t, f]) => <button type="button" key={t} onClick={() => { const [a, b] = f(); setForm({ ...form, start: ymd(a), end: ymd(b) }); }}>{t}</button>)}</div>
          <div className="goals-row">
            <label>Meta em valor (R$)<input inputMode="decimal" value={form.targetValue} onChange={set("targetValue")} placeholder="100000" /></label>
            <label>Meta em quantidade<input inputMode="numeric" value={form.targetCount} onChange={set("targetCount")} placeholder="20" /></label>
          </div>
          <Pick label="Vendedores" empty="nenhum = empresa toda" items={team.map((m) => ({ id: m.id, name: m.name || m.email }))} value={form.ownerIds} onChange={(v) => setForm({ ...form, ownerIds: v })} />
          <Pick label="Funis" empty="nenhum = todos" items={pipes} value={form.pipelineIds} onChange={(v) => setForm({ ...form, pipelineIds: v })} />
          <Pick label="Produtos / ramos" empty="nenhum = todos" items={products} value={form.productIds} onChange={(v) => setForm({ ...form, productIds: v })} none="Nenhum produto cadastrado no CRM." />
          <Pick label="Etiquetas" empty="nenhuma = todas" items={tags} value={form.tagIds} onChange={(v) => setForm({ ...form, tagIds: v })} />
        </div>
        </Sheet>
      )}

      {entry && (
        <Sheet title="Lançar resultado" subtitle={entry.goal.name} onClose={() => setEntry(null)} width={520}
          footer={<div className="goals-actions"><button className="goals-btn ghost" onClick={() => setEntry(null)}>Cancelar</button><button className="goals-btn" onClick={addEntry}>Lançar</button></div>}>
        <div className="goals-form">
          <div className="goals-row">
            <label>Valor (R$)<input inputMode="decimal" value={entry.value} onChange={(e) => setEntry({ ...entry, value: e.target.value })} /></label>
            <label>Quantidade<input inputMode="numeric" value={entry.count} onChange={(e) => setEntry({ ...entry, count: e.target.value })} /></label>
            <label>Data<input type="date" value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} /></label>
          </div>
          <label>Observação<input value={entry.note} onChange={(e) => setEntry({ ...entry, note: e.target.value })} placeholder="Ex.: venda no balcão" /></label>
        </div>
        </Sheet>
      )}

      {progress.length === 0 && (
        <div className="goals-empty-card">
          <div className="goals-empty-ico mascot"><HeloraMascot size={64} /></div>
          <h3>Nenhuma meta criada</h3>
          <p>Defina um valor ou uma quantidade de vendas para um período. O Helora soma sozinho os negócios ganhos no CRM e mostra o progresso de cada vendedor.</p>
          <ul>
            <li><b>Por período:</b> data de início e de fim (mês, trimestre, ano)</li>
            <li><b>Por filtro:</b> vendedor, funil, produto ou etiqueta</li>
            <li><b>Em tempo real:</b> vendido, em negociação e projeção</li>
          </ul>
          {canManage ? <button className="goals-btn" onClick={() => newGoal()}><Plus size={15} /> Criar primeira meta</button> : <small>Peça ao gestor para criar as metas da equipe.</small>}
        </div>
      )}
      {progress.length > 0 && shown.length === 0 && <div className="goals-empty">Nenhuma meta com esses filtros.</div>}
      {shown.length > 0 && (() => {
        const tv = shown.reduce((n, g) => n + (Number(g.targetValue) || 0), 0), v = shown.reduce((n, g) => n + (Number(g.value) || 0), 0);
        const pv = shown.reduce((n, g) => n + (Number(g.pipeValue) || 0), 0);
        const tc = shown.reduce((n, g) => n + (Number(g.targetCount) || 0), 0), c = shown.reduce((n, g) => n + (Number(g.count) || 0), 0);
        const pct = tv ? Math.round(v / tv * 100) : tc ? Math.round(c / tc * 100) : 0;
        return (
          <div className="gp-kpis">
            <div><span>Vendido</span><b>{tv ? brl(v) : `${c} vendas`}</b></div>
            <div><span>Meta</span><b>{tv ? brl(tv) : `${tc} vendas`}</b></div>
            <div><span>Em negociação</span><b>{brl(pv)}</b></div>
            <div className={pct >= 100 ? "ok" : ""}><span>Atingido</span><b>{pct}%</b></div>
          </div>
        );
      })()}
      <div className="gp-list">
        {shown.map((g) => {
          const byVal = Number(g.targetValue) > 0;
          const target = byVal ? Number(g.targetValue) : Number(g.targetCount) || 0, done = byVal ? Number(g.value) || 0 : Number(g.count) || 0;
          const pipe = byVal ? Number(g.pipeValue) || 0 : Number(g.pipeCount) || 0;
          const p = target ? Math.min(100, done / target * 100) : 0, pp = target ? Math.min(100 - p, pipe / target * 100) : 0;
          const isOpen = openId === g.id;
          return (
          <div key={g.id} className={`gp-row ${g.status || "active"} ${isOpen ? "open" : ""}`}>
            <button className="gp-sum" onClick={() => setOpenId(isOpen ? null : g.id)}>
              <span className="gp-name"><b>{g.name}</b><small>{g.status === "future" ? `Começa em ${dBR(g.start)}` : g.status === "ended" ? `Encerrada · ${rangeText(g)}` : `${rangeText(g)} · ${g.daysLeft} dia(s) restantes`}{many(g, "ownerId").length ? ` · ${many(g, "ownerId").map((id) => nameOf(id) || "Vendedor").join(", ")}` : ""}</small></span>
              <span className="gp-nums">{byVal ? `${brl(done)} de ${brl(target)}` : `${done} de ${target} vendas`}</span>
              <span className={`gp-pct ${p >= 100 ? "ok" : ""}`}>{Math.round(target ? done / target * 100 : 0)}%</span>
            </button>
            <div className="gp-bar"><i style={{ width: `${p}%` }} /><em style={{ width: `${pp}%` }} /></div>
            <div className="gp-legend"><span><i /> Vendido</span><span><em /> Em negociação {byVal ? brl(pipe) : `${pipe}`}</span>{g.status === "active" && target > 0 && <span className="gp-proj">No ritmo atual: {byVal ? brl(g.projectedValue) : `${g.projectedCount} vendas`}</span>}</div>
            {isOpen && <div className="gp-detail">
            <GoalCard g={g} filters={filtersOf(g)} />
            <div className="goal-meta">
              {rangeText(g)}{many(g, "ownerId").length ? ` · ${many(g, "ownerId").map((id) => nameOf(id) || "Vendedor").join(", ")}` : " · Empresa toda"}
              <span className="home2-sp" />
              {canManage && <>
              <button title="Lançar resultado" onClick={() => setEntry({ goal: g, value: "", count: "1", note: "", date: new Date().toISOString().slice(0, 10) })}><Plus size={14} /></button>
              <button title="Editar" onClick={() => { setErr(""); setForm({ ...empty, id: g.id, name: g.name, period: g.period, ownerIds: many(g, "ownerId"), pipelineIds: many(g, "pipelineId"), tagIds: many(g, "tagId"), productIds: many(g, "productId"), targetValue: g.targetValue, targetCount: g.targetCount, start: brDay(g.start), end: brDay(g.end) }); }}><Pencil size={14} /></button>
              <button title="Excluir" onClick={() => remove(g)}><Trash2 size={14} /></button>
              </>}
            </div>
            {g.entries?.length > 0 && <div className="goal-entries">{g.entries.map((e) => <div key={e.id}>{new Date(e.date + "T12:00:00").toLocaleDateString("pt-BR")} · {brl(e.value)} · {e.count} {e.note && `· ${e.note}`}<button onClick={async () => { await crm.deleteGoalEntry(g.id, e.id); load(); }}><Trash2 size={12} /></button></div>)}</div>}
          </div>}
          </div>
          );
        })}
      </div>
    </div>
  );
}
