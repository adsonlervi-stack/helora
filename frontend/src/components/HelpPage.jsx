import React, { useEffect, useMemo, useRef, useState } from "react";
import { Rocket, MessageCircle, Search, ChevronRight, Lightbulb, AlertTriangle, Info, ThumbsUp, ThumbsDown, LifeBuoy, Clock, X, BookOpen, ArrowRight, KanbanSquare } from "lucide-react";
import { HELP_CATEGORIES, HELP_ARTICLES, HELP_UPDATED, articleBySlug, articlesOf, categoryOf } from "../helpArticles.js";

const CAT_ICON = { rocket: Rocket, chat: MessageCircle, kanban: KanbanSquare };
const norm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Lê /ajuda, /ajuda/<categoria> e /ajuda/<categoria>/<artigo> do endereço. */
function readPath() {
  const p = window.location.pathname.split("/").filter(Boolean);
  if (p[0] !== "ajuda") return { cat: null, slug: null };
  return { cat: categoryOf(p[1]) ? p[1] : null, slug: p[2] && articleBySlug(p[2]) ? p[2] : null };
}
const hrefOf = (cat, slug) => "/ajuda" + (cat ? "/" + cat : "") + (slug ? "/" + slug : "");

/** Texto com **negrito** e [link](artigo). */
function Rich({ text }) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return parts.map((t, i) => {
    if (/^\*\*[^*]+\*\*$/.test(t)) return <strong key={i}>{t.slice(2, -2)}</strong>;
    const m = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (m) { const a = articleBySlug(m[2]); return a ? <HelpLink key={i} cat={a.cat} slug={a.slug}>{m[1]}</HelpLink> : m[1]; }
    return <React.Fragment key={i}>{t}</React.Fragment>;
  });
}

let goTo = () => {};
function HelpLink({ cat, slug, children, className }) {
  return <a href={hrefOf(cat, slug)} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); goTo(cat, slug); }}>{children}</a>;
}

export default function HelpPage({ onOpenSupport }) {
  const [{ cat, slug }, setLoc] = useState(readPath);
  const [q, setQ] = useState("");
  const scroller = useRef(null);
  goTo = (c, s) => {
    const url = hrefOf(c, s);
    if (window.location.pathname !== url) window.history.pushState(null, "", url);
    setLoc({ cat: c, slug: s });
    setQ("");
    (scroller.current?.closest(".shell-content") || window).scrollTo?.({ top: 0 });
  };
  useEffect(() => {
    const on = () => setLoc(readPath());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  const article = slug ? articleBySlug(slug) : null;
  // Título da aba enquanto está na ajuda (mantém o "(3)" de não lidas); ao sair, volta para "Helora".
  const prefix = () => (document.title.match(/^\(\d+\+?\)\s*/) || [""])[0];
  useEffect(() => { document.title = prefix() + (article ? `${article.title} · Ajuda Helora` : "Central de ajuda · Helora"); }, [article]);
  useEffect(() => () => { document.title = prefix() + "Helora"; }, []);

  return (
    <div className="hp" ref={scroller}>
      {article ? <Article a={article} onOpenSupport={onOpenSupport} /> : cat ? <Category id={cat} /> : <Home q={q} setQ={setQ} onOpenSupport={onOpenSupport} />}
    </div>
  );
}

function SearchBox({ q, setQ, big }) {
  return (
    <label className={`hp-search ${big ? "big" : ""}`}>
      <Search size={big ? 20 : 16} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Busque por uma dúvida. Ex.: conectar WhatsApp" />
      {q && <button onClick={() => setQ("")} aria-label="Limpar"><X size={15} /></button>}
    </label>
  );
}

function searchArticles(q) {
  const t = norm(q).split(/\s+/).filter(Boolean);
  if (!t.length) return [];
  const text = (a) => norm([a.title, a.summary, a.intro, ...a.sections.flatMap((s) => [s.title, ...s.blocks.flatMap((b) => [b.p, b.tip, b.warn, b.note, ...(b.steps || []), ...(b.list || [])])])].join(" "));
  return HELP_ARTICLES.map((a) => ({ a, score: t.reduce((n, w) => n + (norm(a.title).includes(w) ? 3 : 0) + (text(a).includes(w) ? 1 : 0), 0), all: t.every((w) => text(a).includes(w)) }))
    .filter((x) => x.all).sort((x, y) => y.score - x.score).map((x) => x.a);
}

function Home({ q, setQ, onOpenSupport }) {
  const found = useMemo(() => searchArticles(q), [q]);
  return (
    <>
      <div className="hp-hero">
        <span className="hp-kicker"><BookOpen size={15} /> Central de ajuda</span>
        <h1>Como podemos ajudar?</h1>
        <p>Guias passo a passo, com as telas do Helora, para você resolver sozinho em poucos minutos.</p>
        <SearchBox q={q} setQ={setQ} big />
      </div>
      <div className="hp-wrap">
        {q.trim() ? (
          <div className="hp-results">
            <div className="hp-results-h">{found.length ? `${found.length} artigo${found.length > 1 ? "s" : ""} encontrado${found.length > 1 ? "s" : ""}` : "Nada encontrado"}</div>
            {found.map((a) => (
              <HelpLink key={a.slug} cat={a.cat} slug={a.slug} className="hp-row">
                <span><strong>{a.title}</strong><small>{categoryOf(a.cat)?.title} · {a.summary}</small></span><ChevronRight size={18} />
              </HelpLink>
            ))}
            {!found.length && <p className="hp-muted">Tente outras palavras ou <button className="hp-linkbtn" onClick={onOpenSupport}>fale com o suporte</button>.</p>}
          </div>
        ) : (
          <div className="hp-cats">
            {HELP_CATEGORIES.map((c) => {
              const Ico = CAT_ICON[c.icon] || BookOpen;
              const list = articlesOf(c.id);
              return (
                <section key={c.id} className="hp-cat">
                  <HelpLink cat={c.id} className="hp-cat-head">
                    <span className="hp-cat-ico"><Ico size={20} /></span>
                    <span><strong>{c.title}</strong><small>{c.desc}</small></span>
                  </HelpLink>
                  <ul>
                    {list.map((a) => <li key={a.slug}><HelpLink cat={a.cat} slug={a.slug}>{a.title}</HelpLink></li>)}
                  </ul>
                  <HelpLink cat={c.id} className="hp-more">Ver os {list.length} artigos <ArrowRight size={14} /></HelpLink>
                </section>
              );
            })}
          </div>
        )}
        <SupportCard onOpenSupport={onOpenSupport} />
      </div>
    </>
  );
}

function SupportCard({ onOpenSupport }) {
  return (
    <div className="hp-support">
      <span className="hp-cat-ico"><LifeBuoy size={20} /></span>
      <div><strong>Não achou o que procurava?</strong><small>Fale com o suporte do Helora pelo chat. Respondemos por aqui mesmo.</small></div>
      <button className="hp-btn" onClick={onOpenSupport}>Falar com o suporte</button>
    </div>
  );
}

function Crumbs({ cat, article }) {
  const c = categoryOf(cat);
  return (
    <nav className="hp-crumbs" aria-label="Você está em">
      <HelpLink>Central de ajuda</HelpLink>
      <ChevronRight size={13} />
      {article ? <HelpLink cat={cat}>{c?.title}</HelpLink> : <span>{c?.title}</span>}
      {article && <><ChevronRight size={13} /><span>{article.title}</span></>}
    </nav>
  );
}

function Category({ id }) {
  const c = categoryOf(id);
  const Ico = CAT_ICON[c.icon] || BookOpen;
  return (
    <div className="hp-wrap narrow">
      <Crumbs cat={id} />
      <div className="hp-cat-title"><span className="hp-cat-ico lg"><Ico size={24} /></span><div><h1>{c.title}</h1><p>{c.desc}</p></div></div>
      <div className="hp-list">
        {articlesOf(id).map((a, i) => (
          <HelpLink key={a.slug} cat={a.cat} slug={a.slug} className="hp-row">
            <span className="hp-n">{i + 1}</span>
            <span><strong>{a.title}</strong><small>{a.summary}</small></span>
            <ChevronRight size={18} />
          </HelpLink>
        ))}
      </div>
    </div>
  );
}

function Block({ b, onZoom }) {
  if (b.p) return <p><Rich text={b.p} /></p>;
  if (b.steps) return <ol className="hp-steps">{b.steps.map((s, i) => <li key={i}><Rich text={s} /></li>)}</ol>;
  if (b.list) return <ul className="hp-ul">{b.list.map((s, i) => <li key={i}><Rich text={s} /></li>)}</ul>;
  if (b.img) return (
    <figure className="hp-fig">
      <button onClick={() => onZoom(b)} aria-label="Ampliar imagem"><img src={b.img} alt={b.alt} loading="lazy" onLoad={(e) => { e.currentTarget.style.width = e.currentTarget.naturalWidth / 2 + "px"; }} /></button>
      <figcaption>{b.alt}</figcaption>
    </figure>
  );
  const kind = b.tip ? "tip" : b.warn ? "warn" : "note";
  const Ico = kind === "tip" ? Lightbulb : kind === "warn" ? AlertTriangle : Info;
  const label = kind === "tip" ? "Dica" : kind === "warn" ? "Atenção" : "Importante";
  return <div className={`hp-call ${kind}`}><Ico size={17} /><div><strong>{label}</strong> <Rich text={b.tip || b.warn || b.note} /></div></div>;
}

function Article({ a, onOpenSupport }) {
  const [zoom, setZoom] = useState(null);
  const [active, setActive] = useState(a.sections[0]?.id);
  const [vote, setVote] = useState(() => { try { return localStorage.getItem(`helora:help-vote:${a.slug}`); } catch { return null; } });
  useEffect(() => { try { setVote(localStorage.getItem(`helora:help-vote:${a.slug}`)); } catch { setVote(null); } setActive(a.sections[0]?.id); }, [a.slug]);
  useEffect(() => {
    const els = a.sections.map((s) => document.getElementById(`hp-${s.id}`)).filter(Boolean);
    const io = new IntersectionObserver((ents) => {
      const vis = ents.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top);
      if (vis[0]) setActive(vis[0].target.id.slice(3));
    }, { rootMargin: "-10% 0px -70% 0px" });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [a.slug]);
  const doVote = (v) => { setVote(v); try { localStorage.setItem(`helora:help-vote:${a.slug}`, v); } catch {} };
  const jump = (id) => document.getElementById(`hp-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const siblings = articlesOf(a.cat);
  const related = (a.related || []).map(articleBySlug).filter(Boolean);

  return (
    <div className="hp-art-grid">
      <aside className="hp-side">
        <div className="hp-side-h">{categoryOf(a.cat)?.title}</div>
        {siblings.map((s) => <HelpLink key={s.slug} cat={s.cat} slug={s.slug} className={s.slug === a.slug ? "on" : ""}>{s.title}</HelpLink>)}
        <div className="hp-side-h">Outros temas</div>
        {HELP_CATEGORIES.filter((c) => c.id !== a.cat).map((c) => <HelpLink key={c.id} cat={c.id}>{c.title}</HelpLink>)}
      </aside>

      <article className="hp-art">
        <Crumbs cat={a.cat} article={a} />
        <h1>{a.title}</h1>
        <p className="hp-sum">{a.summary}</p>
        <div className="hp-upd"><Clock size={13} /> Atualizado em {HELP_UPDATED}</div>
        <p className="hp-intro"><Rich text={a.intro} /></p>
        {a.before?.length > 0 && (
          <div className="hp-before">
            <strong>Antes de começar</strong>
            <ul>{a.before.map((t, i) => <li key={i}><Rich text={t} /></li>)}</ul>
          </div>
        )}
        {a.sections.map((s) => (
          <section key={s.id} id={`hp-${s.id}`} className="hp-sec">
            <h2>{s.title}</h2>
            {s.blocks.map((b, i) => <Block key={i} b={b} onZoom={setZoom} />)}
          </section>
        ))}
        {a.closing && <p className="hp-closing"><Rich text={a.closing} /></p>}

        <div className="hp-vote">
          {!vote ? (
            <>
              <span>Este artigo respondeu a sua dúvida?</span>
              <button onClick={() => doVote("sim")}><ThumbsUp size={15} /> Sim</button>
              <button onClick={() => doVote("nao")}><ThumbsDown size={15} /> Não</button>
            </>
          ) : vote === "sim" ? (
            <span>Que bom! Obrigado pelo retorno.</span>
          ) : (
            <>
              <span>Poxa! Conte para o suporte o que faltou, que a gente te ajuda e melhora o artigo.</span>
              <button className="hp-btn" onClick={onOpenSupport}>Falar com o suporte</button>
            </>
          )}
        </div>

        {related.length > 0 && (
          <div className="hp-related">
            <h3>Artigos relacionados</h3>
            {related.map((r) => (
              <HelpLink key={r.slug} cat={r.cat} slug={r.slug} className="hp-row">
                <span><strong>{r.title}</strong><small>{r.summary}</small></span><ChevronRight size={18} />
              </HelpLink>
            ))}
          </div>
        )}
      </article>

      <aside className="hp-toc">
        <div className="hp-side-h">Neste artigo</div>
        {a.sections.map((s) => <button key={s.id} className={active === s.id ? "on" : ""} onClick={() => jump(s.id)}>{s.title}</button>)}
      </aside>

      {zoom && (
        <div className="hp-zoom" onClick={() => setZoom(null)}>
          <img src={zoom.img} alt={zoom.alt} />
          <button aria-label="Fechar"><X size={20} /></button>
        </div>
      )}
    </div>
  );
}
