import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bold, Eraser, Highlighter, Image as ImageIcon, Italic, List, ListChecks, ListOrdered, Mic, MicOff, Minus, Paperclip,
  Pencil, Pin, Redo2, RemoveFormatting, Search, Strikethrough, Table, Type, Underline, Undo2, Baseline,
} from 'lucide-react';
import { Card, Empty, MoreButton, PlusButton, confirmDialog, toast } from '../components/ui';
import { relTime } from '../lib/dates';
import { useRoute } from '../lib/router';
import { get, put, remove, restore, useCollection, type Rec } from '../lib/store';

type Mode = 'type' | 'pencil' | 'marker' | 'eraser';
type Stroke = { t: 'pencil' | 'marker'; c: string; w: number; p: number[] };

const INKS = ['#171717', '#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed'];
const MARKERS = ['#fde047', '#86efac', '#93c5fd', '#f9a8d4', '#fdba74'];

/** Strip anything executable from stored HTML (content can arrive via the API). */
function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html ?? ''}</div>`, 'text/html');
  doc.querySelectorAll('script,iframe,object,embed,style,link,meta,form,input,button,textarea,select').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.startsWith('on')) el.removeAttribute(a.name);
      else if ((a.name === 'href' || a.name === 'src' || a.name === 'xlink:href') && (v.startsWith('javascript:') || (v.startsWith('data:') && !v.startsWith('data:image/') && el.tagName !== 'A'))) el.removeAttribute(a.name);
    }
  });
  return doc.body.firstElementChild?.innerHTML ?? '';
}

const exec = (cmd: string, value?: string) => document.execCommand(cmd, false, value);

async function fileToDataUrl(file: File, maxDim = 1400): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file); });
  }
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

export default function Notebook() {
  const pages = [...useCollection('pages')].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
  const { query } = useRoute();
  const [selId, setSelId] = useState<string | null>(query.get('page'));
  const [q, setQ] = useState('');
  const sel = pages.find((p) => p.id === selId) ?? pages[0];
  const plain = (h: string) => (h ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const shown = pages.filter((p) => !q || `${p.title} ${plain(p.html)}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="nb fade-in">
      <Card title="Pages" action={<PlusButton label="New page" onClick={() => setSelId(put('pages', { title: '', html: '' }))} />}>
        <div className="row" style={{ marginBottom: 8, position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: 12 }} className="muted" />
          <input className="input sm" style={{ paddingLeft: 32 }} placeholder="Search pages" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search pages" />
        </div>
        <div className="page-list col" style={{ gap: 2 }}>
          {shown.map((p) => (
            <button key={p.id} className="pg" aria-pressed={p.id === sel?.id} onClick={() => setSelId(p.id)}>
              <div className="row between" style={{ gap: 6 }}>
                <b className="ellipsis" style={{ fontWeight: 500 }}>{p.pinned && <Pin size={11} style={{ marginRight: 4 }} />}{p.title || 'Untitled'}</b>
                <span className="small muted" style={{ flex: 'none' }}>{relTime(p.updatedAt)}</span>
              </div>
              <div className="small muted ellipsis">{plain(p.html).slice(0, 60) || 'Empty page'}</div>
            </button>
          ))}
          {!shown.length && <Empty>{q ? 'No pages match.' : 'No pages yet.'}</Empty>}
        </div>
      </Card>
      {sel ? <Editor key={sel.id} page={sel} /> : <Card><Empty>Create your first page with <b>+</b>.</Empty></Card>}
    </div>
  );
}

function Editor({ page }: { page: Rec }) {
  const editorRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [title, setTitle] = useState(page.title ?? '');
  const [mode, setMode] = useState<Mode>('type');
  const [ink, setInk] = useState(INKS[0]);
  const [marker, setMarker] = useState(MARKERS[0]);
  const [listening, setListening] = useState(false);
  const strokes = useRef<Stroke[]>(Array.isArray(page.drawing) ? page.drawing : []);
  const saveTimer = useRef<number>(undefined);
  const recog = useRef<any>(null);

  // Load HTML once per page; afterwards the DOM is the source of truth while editing.
  useLayoutEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = sanitize(page.html);
  }, []);
  // Remote updates (another device) refresh the page when you are not typing in it.
  useEffect(() => {
    const el = editorRef.current;
    if (el && document.activeElement !== el && sanitize(page.html) !== el.innerHTML) el.innerHTML = sanitize(page.html);
    if (Array.isArray(page.drawing) && JSON.stringify(page.drawing) !== JSON.stringify(strokes.current)) {
      strokes.current = page.drawing;
      redraw();
    }
  }, [page.updatedAt]);

  const save = useCallback(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const html = sanitize(editorRef.current?.innerHTML ?? '');
      const cur = get('pages', page.id);
      if (!cur || cur.html !== html) put('pages', { id: page.id, html });
    }, 500);
  }, [page.id]);

  useEffect(() => () => {
    // flush on unmount
    clearTimeout(saveTimer.current);
    const html = editorRef.current ? sanitize(editorRef.current.innerHTML) : null;
    if (html !== null && get('pages', page.id) && get('pages', page.id)!.html !== html) put('pages', { id: page.id, html });
    recog.current?.stop?.();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => { if ((get('pages', page.id)?.title ?? '') !== title) put('pages', { id: page.id, title }); }, 400);
    return () => clearTimeout(t);
  }, [title]);

  // ── Drawing ──
  const redraw = useCallback(() => {
    const c = canvasRef.current;
    const paper = paperRef.current;
    if (!c || !paper) return;
    const dpr = window.devicePixelRatio || 1;
    const w = paper.clientWidth, h = paper.scrollHeight;
    if (c.width !== w * dpr || c.height !== h * dpr) {
      c.width = w * dpr; c.height = h * dpr; c.style.width = `${w}px`; c.style.height = `${h}px`;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    for (const s of strokes.current) {
      ctx.globalAlpha = s.t === 'marker' ? 0.35 : 1;
      ctx.strokeStyle = s.c;
      ctx.lineWidth = s.w;
      ctx.lineCap = s.t === 'marker' ? 'square' : 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < s.p.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, s.p[i], s.p[i + 1]);
      if (s.p.length === 2) ctx.lineTo(s.p[0] + 0.1, s.p[1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }, []);

  useEffect(() => {
    redraw();
    const ro = new ResizeObserver(redraw);
    if (paperRef.current) ro.observe(paperRef.current);
    if (editorRef.current) ro.observe(editorRef.current);
    return () => ro.disconnect();
  }, [redraw]);

  const drawing = useRef<Stroke | null>(null);
  const pt = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10];
  };
  const eraseAt = (x: number, y: number) => {
    const before = strokes.current.length;
    strokes.current = strokes.current.filter((s) => {
      for (let i = 0; i < s.p.length; i += 2) if (Math.hypot(s.p[i] - x, s.p[i + 1] - y) < 12 + s.w / 2) return false;
      return true;
    });
    if (strokes.current.length !== before) redraw();
  };
  const saveDrawing = () => put('pages', { id: page.id, drawing: strokes.current });

  const onDown = (e: React.PointerEvent) => {
    if (mode === 'type') return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const [x, y] = pt(e);
    if (mode === 'eraser') return eraseAt(x, y);
    drawing.current = mode === 'pencil' ? { t: 'pencil', c: ink, w: e.pressure && e.pointerType === 'pen' ? 1 + e.pressure * 2.5 : 2.2, p: [x, y] } : { t: 'marker', c: marker, w: 16, p: [x, y] };
    strokes.current = [...strokes.current, drawing.current];
    redraw();
  };
  const onMove = (e: React.PointerEvent) => {
    if (mode === 'type' || e.buttons === 0) return;
    const [x, y] = pt(e);
    if (mode === 'eraser') return eraseAt(x, y);
    if (!drawing.current) return;
    drawing.current.p.push(x, y);
    redraw();
  };
  const onUp = () => {
    if (mode === 'type') return;
    drawing.current = null;
    saveDrawing();
  };

  // ── Formatting ──
  const focus = () => editorRef.current?.focus();
  const cmd = (c: string, v?: string) => () => { focus(); exec(c, v); save(); };
  const checklist = () => {
    focus();
    exec('insertUnorderedList');
    const sel = window.getSelection();
    let n: Node | null = sel?.anchorNode ?? null;
    while (n && n !== editorRef.current && (n as Element).tagName !== 'UL') n = n.parentNode;
    if (n && (n as Element).tagName === 'UL') (n as Element).classList.toggle('checklist');
    save();
  };
  const insertTable = () => {
    focus();
    const cells = (tag: string) => `<tr>${`<${tag}><br></${tag}>`.repeat(3)}</tr>`;
    exec('insertHTML', `<table><tbody>${cells('td')}${cells('td')}${cells('td')}</tbody></table><p><br></p>`);
    save();
  };
  const pickFile = (accept: string, onFile: (f: File) => void) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => input.files?.[0] && onFile(input.files[0]);
    input.click();
  };
  const insertImage = () => pickFile('image/*', async (f) => {
    const url = await fileToDataUrl(f);
    focus();
    exec('insertHTML', `<img src="${url}" alt="">`);
    save();
  });
  const attach = () => pickFile('*/*', async (f) => {
    if (f.size > 2_000_000) return toast('Attachments up to 2 MB are stored in the page. Link bigger files instead.');
    const url = await fileToDataUrl(f);
    focus();
    exec('insertHTML', `<a href="${url}" download="${f.name.replace(/"/g, '')}">📎 ${f.name.replace(/[<>&"]/g, '')}</a>&nbsp;`);
    save();
  });
  const voice = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return toast('Dictation isn’t supported here. On Android, use the keyboard’s mic key.');
    if (listening) { recog.current?.stop(); return; }
    const r = new SR();
    r.continuous = true;
    r.interimResults = false;
    r.lang = navigator.language;
    r.onresult = (ev: any) => {
      const text = Array.from(ev.results).slice(ev.resultIndex).map((x: any) => x[0].transcript).join(' ');
      focus();
      exec('insertText', text + ' ');
      save();
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recog.current = r;
    r.start();
    setListening(true);
  };
  const onEditorClick = (e: React.MouseEvent) => {
    const li = (e.target as Element).closest?.('ul.checklist > li');
    if (li && e.clientX - li.getBoundingClientRect().left < 24) {
      li.classList.toggle('done');
      save();
    }
  };
  const download = (name: string, body: string, type: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const B = ({ on, label, icon, pressed }: { on: () => void; label: string; icon: React.ReactNode; pressed?: boolean }) => (
    <button type="button" className="icon-btn sm" aria-label={label} title={label} aria-pressed={pressed} onMouseDown={(e) => e.preventDefault()} onClick={on}>{icon}</button>
  );

  return (
    <div className="stack">
      <section className="card" style={{ padding: 10 }}>
        <div className="toolbar" style={{ marginBottom: 6 }}>
          {([['type', 'Type', <Type size={14} />], ['pencil', 'Pencil', <Pencil size={14} />], ['marker', 'Marker', <Highlighter size={14} />], ['eraser', 'Eraser', <Eraser size={14} />]] as const).map(([m, l, i]) => (
            <button key={m} className="tool-mode" aria-pressed={mode === m} onClick={() => setMode(m)}>{i}{l}</button>
          ))}
          {mode === 'pencil' && <div className="swatches" style={{ marginLeft: 8 }}>{INKS.map((c) => <button key={c} aria-label={`Ink ${c}`} aria-pressed={ink === c} style={{ background: c }} onClick={() => setInk(c)} />)}</div>}
          {mode === 'marker' && <div className="swatches" style={{ marginLeft: 8 }}>{MARKERS.map((c) => <button key={c} aria-label={`Marker ${c}`} aria-pressed={marker === c} style={{ background: c }} onClick={() => setMarker(c)} />)}</div>}
          {(mode === 'pencil' || mode === 'marker' || mode === 'eraser') && strokes.current.length > 0 && (
            <button className="btn sm ghost" onClick={async () => { if (await confirmDialog('Clear all drawings on this page?', { confirmLabel: 'Clear' })) { strokes.current = []; redraw(); saveDrawing(); } }}>Clear drawing</button>
          )}
          <span className="right row" style={{ gap: 2 }}>
            <B on={() => { focus(); exec('undo'); save(); }} label="Undo" icon={<Undo2 size={15} />} />
            <B on={() => { focus(); exec('redo'); save(); }} label="Redo" icon={<Redo2 size={15} />} />
            <MoreButton items={[
              { label: page.pinned ? 'Unpin' : 'Pin to top', onClick: () => put('pages', { id: page.id, pinned: !page.pinned }) },
              { label: 'Export as HTML', onClick: () => download(`${title || 'page'}.html`, `<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>${sanitize(editorRef.current?.innerHTML ?? '')}`, 'text/html') },
              { label: 'Export as text', onClick: () => download(`${title || 'page'}.txt`, `${title}\n\n${editorRef.current?.innerText ?? ''}`, 'text/plain') },
              { label: 'Print', onClick: () => window.print() },
              'divider',
              { label: 'Delete page', danger: true, onClick: () => { const prev = remove('pages', page.id); if (prev) toast('Page deleted', { label: 'Undo', onClick: () => restore('pages', prev) }); } },
            ]} />
          </span>
        </div>
        {mode === 'type' && (
          <div className="toolbar">
            <button className="btn sm ghost" onMouseDown={(e) => e.preventDefault()} onClick={cmd('formatBlock', 'H1')}>H1</button>
            <button className="btn sm ghost" onMouseDown={(e) => e.preventDefault()} onClick={cmd('formatBlock', 'H2')}>H2</button>
            <button className="btn sm ghost" onMouseDown={(e) => e.preventDefault()} onClick={cmd('formatBlock', 'P')} title="Body text">Aa</button>
            <i className="sep" />
            <B on={cmd('bold')} label="Bold" icon={<Bold size={15} />} />
            <B on={cmd('italic')} label="Italic" icon={<Italic size={15} />} />
            <B on={cmd('underline')} label="Underline" icon={<Underline size={15} />} />
            <B on={cmd('strikeThrough')} label="Strikethrough" icon={<Strikethrough size={15} />} />
            <i className="sep" />
            <B on={cmd('insertUnorderedList')} label="Bulleted list" icon={<List size={15} />} />
            <B on={cmd('insertOrderedList')} label="Numbered list" icon={<ListOrdered size={15} />} />
            <B on={checklist} label="Checklist" icon={<ListChecks size={15} />} />
            <B on={cmd('insertHorizontalRule')} label="Divider" icon={<Minus size={15} />} />
            <i className="sep" />
            <B on={cmd('foreColor', '#dc2626')} label="Red text" icon={<Baseline size={15} color="#dc2626" />} />
            <B on={cmd('foreColor', '#2563eb')} label="Blue text" icon={<Baseline size={15} color="#2563eb" />} />
            <B on={cmd('hiliteColor', '#fde68a')} label="Highlight" icon={<Highlighter size={15} />} />
            <B on={cmd('removeFormat')} label="Clear formatting" icon={<RemoveFormatting size={15} />} />
            <i className="sep" />
            <B on={insertTable} label="Insert table" icon={<Table size={15} />} />
            <B on={insertImage} label="Insert image" icon={<ImageIcon size={15} />} />
            <B on={attach} label="Attach file" icon={<Paperclip size={15} />} />
            <B on={voice} label={listening ? 'Stop dictation' : 'Dictate'} pressed={listening} icon={listening ? <MicOff size={15} /> : <Mic size={15} />} />
          </div>
        )}
      </section>
      <div className="paper" ref={paperRef}>
        <input className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled" aria-label="Page title" />
        <div
          ref={editorRef} className="editor" contentEditable={mode === 'type'} suppressContentEditableWarning data-placeholder="Start writing…"
          onInput={save} onBlur={save} onClick={onEditorClick} aria-label="Page content" role="textbox" aria-multiline="true"
          onPaste={(e) => {
            const html = e.clipboardData.getData('text/html');
            if (html) { e.preventDefault(); exec('insertHTML', sanitize(html)); save(); }
          }}
        />
        <canvas
          ref={canvasRef} className={`ink-layer ${mode === 'type' ? 'passive' : mode === 'eraser' ? 'eraser' : 'pencil'}`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        />
      </div>
      <p className="small faint">Saved on this device as you type{page.updatedAt ? ` · edited ${relTime(page.updatedAt)}` : ''}.</p>
    </div>
  );
}
