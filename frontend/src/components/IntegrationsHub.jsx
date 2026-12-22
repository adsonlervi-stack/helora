import React, { useEffect, useState } from "react";
import { Plug, Webhook, FileText, Mail, Plus, ChevronRight, Copy, KanbanSquare, Check, AlertTriangle } from "lucide-react";
import { Sheet, Group, Row, Switch, Button } from "./ui.jsx";
import { notify, askConfirm } from "../dialogs.js";
import {
  api, crm as crmApi, getTeam, createApiKeyApi, revokeApiKeyApi,
  createWebhook, updateWebhook, deleteWebhook, testWebhook, getWebhooks
} from "../api.js";

const errText = (e) => e?.response?.data?.error || e?.message || "Erro";
const ago = (iso) => {
  if (!iso) return "nunca usada";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "ontem" : `há ${d} dias`;
};
const host = (u) => { try { return new URL(u).hostname; } catch { return u; } };
const EVENT_LABEL = {
  "mensagem.recebida": "Mensagem recebida", "mensagem.enviada": "Mensagem enviada", "atendimento.finalizado": "Atendimento finalizado",
  "atendimento.reaberto": "Atendimento reaberto", "atendimento.transferido": "Atendimento transferido", "atendimento.atribuido": "Atendimento atribuído",
  "lead.criado": "Lead criado", "lead.atualizado": "Lead atualizado"
};

/** Tela única com tudo que está integrado na empresa + botão "Nova integração". */
export default function IntegrationsHub({ onOpenDocs }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null); // { kind, item }
  const [creating, setCreating] = useState(false);
  const load = () => api.get("/integrations-overview").then((r) => setData(r.data)).catch((e) => { notify(errText(e), "error"); setData({ apiKeys: [], webhooks: [], forms: [] }); });
  useEffect(() => { load(); }, []);

  if (!data) return <div className="card"><div className="card-subtitle">Carregando integrações…</div></div>;
  const rows = [
    ...data.apiKeys.map((k) => ({
      id: k.id, kind: "key", icon: Plug, color: "#0071e3", item: k, title: k.name,
      sub: `Sistema externo envia dados · chave ${k.prefix}…`,
      status: k.lastUsedAt ? `Último uso ${ago(k.lastUsedAt)}` : "Nunca usada",
      warn: !k.lastUsedAt || Date.now() - new Date(k.lastUsedAt).getTime() > 3 * 86400000,
      tag: k.flow?.active ? `CRM: ${k.flow.pipelineName || "funil"}${k.flow.stageName ? ` · ${k.flow.stageName}` : ""}` : null
    })),
    ...data.webhooks.map((w) => ({
      id: w.id, kind: "hook", icon: Webhook, color: "#7248B9", item: w, title: `Avisa ${host(w.url)}`,
      sub: w.events?.length ? w.events.map((e) => EVENT_LABEL[e] || e).join(", ") : "Todos os eventos",
      status: !w.active ? "Pausado" : w.lastAt ? `${w.lastStatus >= 200 && w.lastStatus < 300 ? "Entregue" : `Falhou (${w.lastStatus || w.lastError || "erro"})`} ${ago(w.lastAt)}` : "Ainda não disparou",
      warn: !w.active || (w.lastStatus && (w.lastStatus < 200 || w.lastStatus >= 300))
    })),
    ...data.forms.map((f) => ({
      id: f.id, kind: "form", icon: FileText, color: "#34a853", item: f, title: f.name, sub: `Formulário do site → ${f.pipelineName || "primeiro funil"}`,
      status: `${f.count} lead(s) recebido(s)`
    })),
    ...(data.email ? [{ id: "email", kind: "email", icon: Mail, color: "#ea4335", item: data.email, title: "E-mail da empresa", sub: data.email.user || "Conectado", status: "Conectado" }] : [])
  ];

  return (
    <div className="card igx">
      <div className="igx-head">
        <div>
          <div className="card-title">Integrações ativas <span className="igx-count">{rows.length}</span></div>
          <div className="card-subtitle">Sistemas, sites e serviços ligados ao Helora. Clique em uma para ver os detalhes.</div>
        </div>
        <button type="button" className="connect-btn" onClick={() => setCreating(true)}><Plus size={15} /> Nova integração</button>
      </div>
      {!rows.length && <div className="ap-empty">Nenhuma integração ainda. Clique em Nova integração para começar.</div>}
      <div className="igx-list">
        {rows.map((r) => (
          <button type="button" key={`${r.kind}-${r.id}`} className="igx-row" onClick={() => setOpen(r)}>
            <span className="igx-ico" style={{ background: r.color }}><r.icon size={17} /></span>
            <span className="igx-main">
              <strong>{r.title}</strong>
              <span>{r.sub}</span>
            </span>
            {r.tag && <span className="igx-tag"><KanbanSquare size={12} /> {r.tag}</span>}
            <span className={`igx-status${r.warn ? " warn" : ""}`}>{r.warn ? <AlertTriangle size={12} /> : <Check size={12} />} {r.status}</span>
            <ChevronRight size={16} className="igx-chev" />
          </button>
        ))}
      </div>
      {onOpenDocs && <button type="button" className="igx-docs" onClick={onOpenDocs}>Documentação da API e exemplos de código</button>}

      {open?.kind === "key" && <KeySheet k={open.item} onClose={() => setOpen(null)} reload={load} />}
      {open?.kind === "hook" && <HookSheet w={open.item} onClose={() => setOpen(null)} reload={load} />}
      {open?.kind === "form" && <Sheet title={open.item.name} subtitle="Formulário do site" onClose={() => setOpen(null)} width={480}>
        <Group><Row label="Funil">{open.item.pipelineName || "Primeiro funil"}</Row><Row label="Leads recebidos">{open.item.count}</Row></Group>
        <p className="cv-muted">Para editar ou pegar o link, vá em Conexões → Formulários do site.</p>
      </Sheet>}
      {open?.kind === "email" && <Sheet title="E-mail da empresa" onClose={() => setOpen(null)} width={480}>
        <Group><Row label="Conta">{open.item.user || "Conectado"}</Row></Group>
        <p className="cv-muted">Para trocar ou desconectar, vá em Conexões.</p>
      </Sheet>}
      {creating && <NewIntegrationSheet onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); load().then?.(() => {}); if (r) setOpen(r); }} />}
    </div>
  );
}

/** Configuração "cliente novo por esta integração vira card no funil". */
function CrmFlow({ keyId, flow, onSaved }) {
  const [pipes, setPipes] = useState(null);
  const [team, setTeam] = useState([]);
  const [f, setF] = useState({ active: !!flow?.active, pipelineId: flow?.pipelineId || "", stage: flow?.stage || "", ownerId: flow?.ownerId || "", origem: flow?.origem || "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    crmApi.pipelines().then((l) => { setPipes(l || []); if (!f.pipelineId && l?.[0]) setF((v) => ({ ...v, pipelineId: l[0].id, stage: l[0].stages?.[0]?.id || "" })); }).catch(() => setPipes([]));
    getTeam().then((l) => setTeam(Array.isArray(l) ? l : l?.members || [])).catch(() => {});
  }, []);
  if (!pipes) return null;
  if (!pipes.length) return <p className="cv-muted">Crie um funil no CRM para ligar esta integração a ele.</p>;
  const pipe = pipes.find((p) => p.id === f.pipelineId) || pipes[0];
  const save = async (next = f) => {
    setBusy(true);
    try { await api.put(`/api-keys/${keyId}/flow`, next); notify("Integração com o CRM salva.", "success"); onSaved?.(); }
    catch (e) { notify(errText(e), "error"); }
    setBusy(false);
  };
  return (
    <Group title="Enviar para o CRM" hint="Cada cliente novo que chegar por esta integração vira um card no funil escolhido. Se o cliente já tem um card em andamento nesse funil, não cria outro." keepHint>
      <Row label="Criar card no funil"><Switch checked={f.active} onChange={(v) => { const n = { ...f, active: v }; setF(n); if (flow || v) save(n); }} /></Row>
      {f.active && <>
        <Row label="Funil">
          <select value={pipe.id} onChange={(e) => { const p = pipes.find((x) => x.id === e.target.value); setF({ ...f, pipelineId: p.id, stage: p.stages?.[0]?.id || "" }); }}>
            {pipes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Row>
        <Row label="Etapa">
          <select value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })}>
            {(pipe.stages || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Row>
        <Row label="Responsável">
          <select value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}>
            <option value="">Ninguém (fica livre)</option>
            {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Row>
        <Row label="Origem no card"><input value={f.origem} onChange={(e) => setF({ ...f, origem: e.target.value })} placeholder="Ex.: Cotador do site" /></Row>
        <div style={{ padding: "8px 12px" }}><Button disabled={busy} onClick={() => save()}>{busy ? "Salvando…" : "Salvar"}</Button></div>
      </>}
    </Group>
  );
}

function KeySheet({ k, onClose, reload }) {
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");
  return (
    <Sheet title={k.name} subtitle="Sistema externo que usa a API do Helora" onClose={onClose} width={620}
      footer={<Button variant="danger" onClick={async () => { if (await askConfirm(`Revogar a chave "${k.name}"? O sistema que usa ela para de funcionar na hora.`, { title: "Revogar chave", okText: "Revogar", danger: true })) { await revokeApiKeyApi(k.id); notify("Chave revogada.", "success"); onClose(); reload(); } }}>Revogar chave</Button>}>
      <Group title="Situação">
        <Row label="Chave">{k.prefix}…</Row>
        <Row label="Criada em">{fmt(k.createdAt)}</Row>
        <Row label="Último uso">{k.lastUsedAt ? `${fmt(k.lastUsedAt)} (${ago(k.lastUsedAt)})` : "Nunca usada"}</Row>
        {k.flow?.count ? <Row label="Cards criados no CRM">{k.flow.count}</Row> : null}
      </Group>
      <Group title="O que este sistema chamou" hint={k.calls?.length ? "Desde a última atualização do servidor." : "Nenhuma chamada desde a última atualização do servidor."}>
        {(k.calls || []).map((c) => (
          <Row key={c.route} label={<code style={{ fontSize: 12 }}>{c.route}</code>}>
            <span className={c.lastStatus >= 400 ? "igx-bad" : ""}>{c.count}× · {ago(c.lastAt)}{c.errors ? ` · ${c.errors} erro(s), último ${c.lastError}` : ""}</span>
          </Row>
        ))}
      </Group>
      <CrmFlow keyId={k.id} flow={k.flow} onSaved={reload} />
    </Sheet>
  );
}

function HookSheet({ w, onClose, reload }) {
  const [events, setEvents] = useState(null);
  const [sel, setSel] = useState(w.events || []);
  useEffect(() => { getWebhooks().then((d) => setEvents(d.events || [])).catch(() => setEvents([])); }, []);
  const toggle = (ev) => setSel((l) => (l.includes(ev) ? l.filter((x) => x !== ev) : [...l, ev]));
  return (
    <Sheet title={`Avisa ${host(w.url)}`} subtitle="O Helora manda um aviso (POST JSON) para este endereço quando algo acontece" onClose={onClose} width={600}
      footer={<>
        <Button variant="danger" onClick={async () => { if (await askConfirm("Apagar este webhook? O sistema deixa de receber os avisos.", { okText: "Apagar", danger: true })) { await deleteWebhook(w.id); onClose(); reload(); } }}>Apagar</Button>
        <Button variant="secondary" onClick={async () => { try { const r = await testWebhook(w.id); notify(r?.ok === false ? `Falhou: ${r.status || r.error || ""}` : "Teste enviado.", r?.ok === false ? "error" : "success"); reload(); } catch (e) { notify(errText(e), "error"); } }}>Enviar teste</Button>
        <Button onClick={async () => { await updateWebhook(w.id, { events: sel }); notify("Webhook salvo.", "success"); reload(); onClose(); }}>Salvar</Button>
      </>}>
      <Group title="Situação">
        <Row label="Endereço"><span style={{ wordBreak: "break-all" }}>{w.url}</span></Row>
        <Row label="Ativo"><Switch checked={w.active} onChange={async (v) => { await updateWebhook(w.id, { active: v }); reload(); onClose(); }} /></Row>
        <Row label="Último aviso">{w.lastAt ? `${new Date(w.lastAt).toLocaleString("pt-BR")} · ${w.lastStatus >= 200 && w.lastStatus < 300 ? "entregue" : `falhou (${w.lastStatus || w.lastError})`}` : "Ainda não disparou"}</Row>
        <Row label="Segredo (assinatura)"><span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><code style={{ fontSize: 11 }}>{String(w.secret || "").slice(0, 10)}…</code><button type="button" className="pill-btn" onClick={() => { navigator.clipboard?.writeText(w.secret || ""); notify("Segredo copiado.", "success"); }}><Copy size={12} /></button></span></Row>
      </Group>
      <Group title="Quando avisar" hint="Nada marcado = avisa tudo.">
        {(events || []).map((ev) => <Row key={ev} label={EVENT_LABEL[ev] || ev}><Switch checked={sel.includes(ev)} onChange={() => toggle(ev)} /></Row>)}
      </Group>
    </Sheet>
  );
}

function NewIntegrationSheet({ onClose, onDone }) {
  const [kind, setKind] = useState(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const TYPES = [
    { id: "key", icon: Plug, color: "#0071e3", title: "Receber dados de um sistema ou site", desc: "Gera uma chave de API. O sistema externo cria clientes, abre atendimentos e manda mensagens, e você escolhe em que funil do CRM eles entram." },
    { id: "hook", icon: Webhook, color: "#7248B9", title: "Avisar outro sistema (webhook)", desc: "O Helora avisa um endereço seu quando chega mensagem, um atendimento é transferido, um lead é criado…" },
    { id: "form", icon: FileText, color: "#34a853", title: "Formulário do site", desc: "Quem preenche vira card no CRM. Funciona com site próprio, Google Forms, RD Station…" }
  ];
  const createKey = async () => {
    setBusy(true);
    try { setCreated(await createApiKeyApi(name.trim() || "Integração")); } catch (e) { notify(errText(e), "error"); }
    setBusy(false);
  };
  const createHook = async () => {
    if (!/^https?:\/\//.test(url.trim())) return notify("Informe um endereço que comece com https://", "error");
    setBusy(true);
    try { await createWebhook({ url: url.trim(), events: [] }); notify("Webhook criado.", "success"); onDone(null); } catch (e) { notify(errText(e), "error"); }
    setBusy(false);
  };
  return (
    <Sheet title="Nova integração" subtitle={!kind ? "O que você quer integrar?" : TYPES.find((t) => t.id === kind)?.title} onClose={onClose} width={600}>
      {!kind && <div className="igx-types">
        {TYPES.map((t) => (
          <button type="button" key={t.id} className="igx-type" onClick={() => setKind(t.id)}>
            <span className="igx-ico" style={{ background: t.color }}><t.icon size={17} /></span>
            <span className="igx-main"><strong>{t.title}</strong><span>{t.desc}</span></span>
            <ChevronRight size={16} className="igx-chev" />
          </button>
        ))}
      </div>}
      {kind === "key" && !created && <>
        <Group title="Nome da integração" hint="Ex.: Cotador do site, Sistema da corretora.">
          <Row label="Nome"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Cotador do site" /></Row>
        </Group>
        <Button disabled={busy} onClick={createKey}>{busy ? "Gerando…" : "Gerar chave"}</Button>
      </>}
      {kind === "key" && created && <>
        <Group title="Chave gerada" hint="Copie agora e passe para quem cuida do sistema externo. Por segurança, ela não aparece de novo." keepHint>
          <div className="api-key-new" style={{ margin: 10 }}>
            <code>{created.key}</code>
            <button type="button" className="pill-btn" onClick={() => { navigator.clipboard?.writeText(created.key); notify("Chave copiada.", "success"); }}><Copy size={14} /> Copiar</button>
          </div>
        </Group>
        <CrmFlow keyId={created.id} flow={null} />
        <Button onClick={() => onDone(null)}>Concluir</Button>
      </>}
      {kind === "hook" && <>
        <Group title="Endereço que vai receber os avisos" hint="Depois de criar, clique nele na lista para escolher os eventos e enviar um teste.">
          <Row label="URL"><input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://seusistema.com/webhook/helora" /></Row>
        </Group>
        <Button disabled={busy} onClick={createHook}>{busy ? "Criando…" : "Criar webhook"}</Button>
      </>}
      {kind === "form" && <p className="cv-muted">Os formulários ficam em <b>Conexões → Formulários do site</b>: lá você cria, escolhe o funil e copia o link. Assim que criar, ele aparece aqui na lista.</p>}
      {kind && !created && <button type="button" className="igx-docs" onClick={() => setKind(null)}>Voltar</button>}
    </Sheet>
  );
}
