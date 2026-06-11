import { useState, useEffect, useRef, useMemo } from 'react';
import {
  AlertTriangle, Save, Loader2, TableProperties,
  Copy, Clipboard, Plus, Trash2, ChevronDown, ChevronRight,
} from 'lucide-react';

const API            = 'http://localhost:8000';
const VIRT_ROWS      = 100;   // 항상 보여줄 최소 행 수
const DEFAULT_COL_W  = 110;
const MIN_COL_W      = 28;
const DEFAULT_ROW_H  = 22;
const MIN_ROW_H      = 14;
const ROW_NUM_W      = 52;

// ── helpers ───────────────────────────────────────────────────────────────────
function colLetter(n) {
  let s = '';
  for (let x = n + 1; x > 0; x = Math.floor((x - 1) / 26))
    s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
function cellAddr(r, c)         { return `${colLetter(c)}${r + 1}`; }
function rangeAddr(r1,c1,r2,c2) {
  return r1===r2&&c1===c2 ? cellAddr(r1,c1) : `${cellAddr(r1,c1)}:${cellAddr(r2,c2)}`;
}
function norm(sel) {
  return {
    r1: Math.min(sel.anchor.r, sel.focus.r),
    r2: Math.max(sel.anchor.r, sel.focus.r),
    c1: Math.min(sel.anchor.c, sel.focus.c),
    c2: Math.max(sel.anchor.c, sel.focus.c),
  };
}

// ── Grid ──────────────────────────────────────────────────────────────────────
function Grid({ rows, onRowsChange }) {
  const totalRows = Math.max(rows.length, VIRT_ROWS);
  const numCols   = useMemo(() => Math.max(...rows.map(r => r.length), 1), [rows]);

  const [sel,     setSel]     = useState({ anchor:{r:0,c:0}, focus:{r:0,c:0} });
  const [editCell,setEdit]    = useState(null);     // {r,c} | null
  const [editVal, setEditVal] = useState('');
  const [colWMap, setCWMap]   = useState({});       // { colIdx: width }
  const [rowHMap, setRHMap]   = useState({});       // { rowIdx: height }
  const [flash,   setFlash]   = useState(false);

  const mdRef    = useRef(false);  // is mouse button held?
  const contRef  = useRef(null);
  const inputRef = useRef(null);

  const sr = useMemo(() => norm(sel), [sel]);

  const getCW = ci => colWMap[ci] ?? DEFAULT_COL_W;
  const getRH = ri => rowHMap[ri] ?? DEFAULT_ROW_H;
  const getCell = (ri, ci) => rows[ri]?.[ci] ?? '';

  const inSel  = (r,c) => r>=sr.r1&&r<=sr.r2&&c>=sr.c1&&c<=sr.c2;
  const isFoc  = (r,c) => r===sel.focus.r&&c===sel.focus.c;
  const isEdit = (r,c) => editCell&&editCell.r===r&&editCell.c===c;

  // ── commit edit ────────────────────────────────────────────────────────────
  function commitEdit(nextR, nextC) {
    if (!editCell) return;
    const { r, c } = editCell;
    const origVal = getCell(r, c);

    // virtual row + empty value → nothing to save
    if (editVal === '' && r >= rows.length) {
      setEdit(null);
      if (nextR !== undefined) moveTo(nextR, nextC);
      return;
    }

    // no actual change → don't mark modified
    if (editVal === origVal) {
      setEdit(null);
      if (nextR !== undefined) moveTo(nextR, nextC);
      return;
    }

    const newRows = rows.map(row => [...row]);
    while (newRows.length <= r) newRows.push([]);         // expand rows
    while (newRows[r].length <= c) newRows[r].push('');   // expand cols
    newRows[r][c] = editVal;
    onRowsChange(newRows);
    setEdit(null);
    if (nextR !== undefined) moveTo(nextR, nextC);
  }

  function startEdit(r, c, initial) {
    const v = initial !== undefined ? initial : getCell(r, c);
    setEditVal(v);
    setEdit({ r, c });
    setSel({ anchor:{r,c}, focus:{r,c} });
  }

  // ── move selection ─────────────────────────────────────────────────────────
  function moveTo(r, c, extend = false) {
    const nr = Math.max(0, Math.min(r, totalRows - 1));
    const nc = Math.max(0, Math.min(c, numCols - 1));
    setSel(prev => extend
      ? { ...prev, focus:{r:nr,c:nc} }
      : { anchor:{r:nr,c:nc}, focus:{r:nr,c:nc} }
    );
  }

  // ── mouse ──────────────────────────────────────────────────────────────────
  function onCellMD(e, r, c) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (editCell) commitEdit();
    mdRef.current = true;
    if (e.shiftKey) setSel(prev => ({ ...prev, focus:{r,c} }));
    else            setSel({ anchor:{r,c}, focus:{r,c} });
    contRef.current?.focus({ preventScroll: true });
  }
  const onCellME  = (r, c) => { if (mdRef.current) setSel(prev=>({...prev,focus:{r,c}})); };
  const onCellDbl = (r, c) => startEdit(r, c);

  function onRowHdrClick(e, ri) {
    if (editCell) commitEdit();
    if (e.shiftKey) setSel(prev=>({anchor:{r:prev.anchor.r,c:0}, focus:{r:ri,c:numCols-1}}));
    else            setSel({anchor:{r:ri,c:0}, focus:{r:ri,c:numCols-1}});
    contRef.current?.focus({ preventScroll: true });
  }
  function onColHdrClick(e, ci) {
    if (editCell) commitEdit();
    if (e.shiftKey) setSel(prev=>({anchor:{r:0,c:prev.anchor.c}, focus:{r:totalRows-1,c:ci}}));
    else            setSel({anchor:{r:0,c:ci}, focus:{r:totalRows-1,c:ci}});
    contRef.current?.focus({ preventScroll: true });
  }
  function selectAll() {
    if (editCell) commitEdit();
    setSel({anchor:{r:0,c:0}, focus:{r:totalRows-1,c:numCols-1}});
    contRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    const onUp = () => { mdRef.current = false; };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, []);

  // ── keyboard ───────────────────────────────────────────────────────────────
  function onGridKey(e) {
    if (editCell) return;
    const fr = sel.focus.r, fc = sel.focus.c;

    if (e.ctrlKey || e.metaKey) {
      if (e.key==='a') { e.preventDefault(); selectAll(); return; }
      if (e.key==='c') { e.preventDefault(); doCopy();    return; }
      if (e.key==='v') { e.preventDefault(); doPaste();   return; }
      if (e.key==='x') { e.preventDefault(); doCopy(); clearSel(); return; }
    }
    if (e.key==='Delete'||e.key==='Backspace') { e.preventDefault(); clearSel(); return; }
    if (e.key==='F2')    { e.preventDefault(); startEdit(fr,fc); return; }
    if (e.key==='Tab')   { e.preventDefault(); moveTo(fr, fc+(e.shiftKey?-1:1)); return; }
    if (e.key==='Escape') return;
    if (e.key==='Enter') { e.preventDefault(); moveTo(fr+(e.shiftKey?-1:1), fc); return; }
    if (e.key==='Home')  { e.preventDefault(); moveTo(fr, 0, e.shiftKey); return; }
    if (e.key==='End')   { e.preventDefault(); moveTo(fr, numCols-1, e.shiftKey); return; }
    if (e.key==='PageDown') { e.preventDefault(); moveTo(fr+20, fc, e.shiftKey); return; }
    if (e.key==='PageUp')   { e.preventDefault(); moveTo(fr-20, fc, e.shiftKey); return; }

    const ARR = { ArrowRight:[0,1], ArrowLeft:[0,-1], ArrowDown:[1,0], ArrowUp:[-1,0] };
    if (ARR[e.key]) {
      e.preventDefault();
      const [dr,dc] = ARR[e.key];
      moveTo(fr+dr, fc+dc, e.shiftKey);
      return;
    }
    if (e.key.length===1 && !e.ctrlKey && !e.metaKey) startEdit(fr, fc, e.key);
  }

  function onInputKey(e) {
    if (!editCell) return;
    const { r, c } = editCell;
    if (e.key==='Escape') { setEdit(null); e.preventDefault(); return; }
    if (e.key==='Enter' && !e.shiftKey) { commitEdit(r+1, c); e.preventDefault(); return; }
    if (e.key==='Enter' &&  e.shiftKey) { commitEdit(r-1, c); e.preventDefault(); return; }
    if (e.key==='Tab') { commitEdit(r, c+(e.shiftKey?-1:1)); e.preventDefault(); }
  }

  useEffect(() => {
    if (editCell && inputRef.current) {
      inputRef.current.focus();
      const orig = getCell(editCell.r, editCell.c);
      if (editVal === orig) inputRef.current.select();
      else {
        const n = inputRef.current.value.length;
        inputRef.current.setSelectionRange(n, n);
      }
    }
    if (!editCell) contRef.current?.focus({ preventScroll: true });
  }, [editCell]); // eslint-disable-line

  // ── copy / paste / clear ───────────────────────────────────────────────────
  function doCopy() {
    const { r1,r2,c1,c2 } = sr;
    const text = Array.from({length:r2-r1+1}, (_, ri) => {
      const row = rows[r1+ri] ?? [];
      return Array.from({length:c2-c1+1}, (_, ci) => row[c1+ci] ?? '').join('\t');
    }).join('\n');
    navigator.clipboard.writeText(text).catch(()=>{});
    setFlash(true); setTimeout(() => setFlash(false), 350);
  }

  async function doPaste() {
    try {
      const text   = await navigator.clipboard.readText();
      const pasted = text.replace(/\r\n/g,'\n').split('\n').map(r=>r.split('\t'));
      const { r1, c1 } = sr;
      const newRows = rows.map(r=>[...r]);
      pasted.forEach((pRow, ri) => {
        const tr = r1+ri;
        while (newRows.length <= tr) newRows.push([]);
        pRow.forEach((v, ci) => {
          const tc = c1+ci;
          while (newRows[tr].length <= tc) newRows[tr].push('');
          newRows[tr][tc] = v;
        });
      });
      onRowsChange(newRows);
      const r2e = Math.min(r1+pasted.length-1, totalRows-1);
      const c2e = c1+(pasted[0]?.length??1)-1;
      setSel({ anchor:{r:r1,c:c1}, focus:{r:r2e,c:c2e} });
    } catch {}
  }

  function clearSel() {
    const { r1,r2,c1,c2 } = sr;
    const newRows = rows.map((row,ri) => {
      if (ri<r1||ri>r2) return row;
      return row.map((v,ci)=>(ci>=c1&&ci<=c2)?'':v);
    });
    onRowsChange(newRows);
  }

  // ── row ops ────────────────────────────────────────────────────────────────
  function insertRowBelow() {
    const after = Math.min(sr.r2, rows.length - 1);
    const newRows = [...rows];
    newRows.splice(after + 1, 0, Array(numCols).fill(''));
    onRowsChange(newRows);
    // shift rowHeights down for rows after insertion
    setRHMap(prev => {
      const next = {};
      Object.entries(prev).forEach(([k,v]) => {
        const ki = Number(k);
        next[ki <= after ? ki : ki + 1] = v;
      });
      return next;
    });
    setSel({ anchor:{r:after+1,c:sr.c1}, focus:{r:after+1,c:sr.c1} });
  }

  function deleteSelRows() {
    const { r1,r2,c1 } = sr;
    const dataR2  = Math.min(r2, rows.length-1);
    if (dataR2 < r1) return;
    const newRows = rows.filter((_,ri)=>ri<r1||ri>dataR2);
    onRowsChange(newRows);
    const nr = Math.min(r1, Math.max(newRows.length-1, 0));
    setSel({ anchor:{r:nr,c:c1}, focus:{r:nr,c:c1} });
  }

  // ── column resize ──────────────────────────────────────────────────────────
  function startColResize(e, ci) {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX, sw = getCW(ci);
    function onMove(ev) {
      setCWMap(prev => ({ ...prev, [ci]: Math.max(MIN_COL_W, sw + ev.clientX - sx) }));
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup',   onUp);
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup',   onUp);
  }

  // ── row resize ─────────────────────────────────────────────────────────────
  function startRowResize(e, ri) {
    e.preventDefault(); e.stopPropagation();
    const sy = e.clientY, sh = getRH(ri);
    function onMove(ev) {
      setRHMap(prev => ({ ...prev, [ri]: Math.max(MIN_ROW_H, sh + ev.clientY - sy) }));
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup',   onUp);
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup',   onUp);
  }

  // ── formula bar ────────────────────────────────────────────────────────────
  const fbarVal = editCell ? editVal : getCell(sel.focus.r, sel.focus.c);

  function onFbarChange(e) {
    if (editCell) setEditVal(e.target.value);
    else          startEdit(sel.focus.r, sel.focus.c, e.target.value);
  }
  function onFbarKey(e) {
    if (e.key==='Enter')  { if (editCell) commitEdit(); e.target.blur(); }
    if (e.key==='Escape') { setEdit(null); e.target.blur(); }
  }

  const selText  = rangeAddr(sr.r1,sr.c1,sr.r2,sr.c2);
  const multiSel = sr.r1!==sr.r2 || sr.c1!==sr.c2;

  // ── render ─────────────────────────────────────────────────────────────────
  return (
    <div style={{display:'flex',flexDirection:'column',height:'100%',minHeight:0}}>

      {/* formula bar */}
      <div style={{
        display:'flex',alignItems:'stretch',borderBottom:'1px solid #c8c8c8',
        background:'#fafafa',flexShrink:0,height:28,
      }}>
        <div style={{
          display:'flex',alignItems:'center',justifyContent:'center',
          width:100,borderRight:'1px solid #c8c8c8',
          fontSize:12,fontFamily:'monospace',fontWeight:700,color:'#333',
          flexShrink:0,background:'#eee',padding:'0 6px',letterSpacing:0.5,
        }}>
          {selText}
        </div>
        <div style={{
          display:'flex',alignItems:'center',padding:'0 8px',
          borderRight:'1px solid #c8c8c8',color:'#888',fontSize:12,
          fontStyle:'italic',flexShrink:0,background:'#f4f4f4',userSelect:'none',
        }}>
          fx
        </div>
        <input
          value={fbarVal}
          onChange={onFbarChange}
          onKeyDown={onFbarKey}
          onFocus={() => { if (!editCell) startEdit(sel.focus.r, sel.focus.c); }}
          style={{
            flex:1,border:'none',outline:'none',padding:'0 10px',
            fontSize:12,background:'white',fontFamily:'inherit',
          }}
          placeholder="셀 값 입력..."
        />
      </div>

      {/* toolbar */}
      <div style={{
        display:'flex',alignItems:'center',gap:2,padding:'2px 4px',
        borderBottom:'1px solid #d8d8d8',background:'#f5f5f5',
        flexShrink:0,flexWrap:'wrap',
      }}>
        <TBtn onClick={doCopy}          label="복사"     title="Ctrl+C" icon={<Copy size={11}/>} />
        <TBtn onClick={doPaste}         label="붙여넣기" title="Ctrl+V" icon={<Clipboard size={11}/>} />
        <Sep/>
        <TBtn onClick={insertRowBelow}  label="행 삽입"  icon={<Plus size={11}/>} />
        <TBtn onClick={deleteSelRows}   label="행 삭제"  icon={<Trash2 size={11}/>} danger />
        <Sep/>
        <TBtn onClick={clearSel}        label="셀 지우기" icon={<span style={{fontSize:10,lineHeight:1}}>✕</span>} title="Delete"/>
        <span style={{marginLeft:'auto',fontSize:10,color:'#aaa',fontFamily:'monospace',paddingRight:4}}>
          {rows.length}행 데이터 · {numCols}열
          {multiSel&&` | 선택 ${sr.r2-sr.r1+1}×${sr.c2-sr.c1+1}`}
          &nbsp;·&nbsp;더블클릭/Enter 편집 · Shift+방향키 범위선택 · Ctrl+C/V 복붙
        </span>
      </div>

      {/* scrollable grid */}
      <div
        ref={contRef}
        tabIndex={0}
        onKeyDown={onGridKey}
        style={{flex:1,overflow:'auto',outline:'none',minHeight:0,cursor:'default'}}
      >
        <table style={{
          borderCollapse:'collapse',
          tableLayout:'fixed',
          minWidth: ROW_NUM_W + numCols * DEFAULT_COL_W + 100,
        }}>
          {/* colgroup controls visual widths with table-layout:fixed */}
          <colgroup>
            <col style={{width:ROW_NUM_W, minWidth:ROW_NUM_W}}/>
            {Array.from({length:numCols},(_,ci)=>(
              <col key={ci} style={{width:getCW(ci), minWidth:MIN_COL_W}}/>
            ))}
            <col style={{width:'100%'}}/>
          </colgroup>

          {/* column headers */}
          <thead style={{position:'sticky',top:0,zIndex:20}}>
            <tr style={{height:DEFAULT_ROW_H}}>
              {/* corner */}
              <th onClick={selectAll} title="전체 선택 (Ctrl+A)" style={{
                ...TH_BASE,borderRight:'2px solid #aaa',cursor:'pointer',
                width:ROW_NUM_W,
              }}>◼</th>

              {Array.from({length:numCols},(_,ci)=>{
                const hl = ci>=sr.c1&&ci<=sr.c2;
                return (
                  <th key={ci} onClick={e=>onColHdrClick(e,ci)} style={{
                    ...TH_BASE,
                    width:getCW(ci),
                    background: hl?'#b3cfff':'#efefef',
                    color: hl?'#1a4fd6':'#555',
                    fontWeight: hl?700:600,
                    cursor:'pointer',
                    position:'relative',
                  }}>
                    {colLetter(ci)}
                    {/* col resize handle */}
                    <div
                      onMouseDown={e=>startColResize(e,ci)}
                      onClick={e=>e.stopPropagation()}
                      title="열 너비 조정"
                      style={{
                        position:'absolute',right:0,top:0,bottom:0,
                        width:5,cursor:'col-resize',zIndex:5,
                        background:'transparent',
                      }}
                    />
                  </th>
                );
              })}
              <th style={{...TH_BASE,borderRight:'none'}}/>
            </tr>
          </thead>

          <tbody>
            {Array.from({length:totalRows},(_,ri)=>{
              const rh     = getRH(ri);
              const rowHl  = ri>=sr.r1&&ri<=sr.r2;
              const isVirt = ri >= rows.length;

              return (
                <tr key={ri}>
                  {/* row header */}
                  <td
                    onClick={e=>onRowHdrClick(e,ri)}
                    style={{
                      ...ROW_NUM_STYLE,
                      height:rh,
                      background: rowHl?'#b3cfff':'#f4f4f4',
                      color:      rowHl?'#1a4fd6':'#888',
                      fontWeight: rowHl?700:400,
                      cursor:'pointer',
                      position:'relative',
                    }}
                  >
                    <span style={{pointerEvents:'none'}}>{ri+1}</span>
                    {/* row resize handle */}
                    <div
                      onMouseDown={e=>startRowResize(e,ri)}
                      onClick={e=>e.stopPropagation()}
                      title="행 높이 조정"
                      style={{
                        position:'absolute',bottom:0,left:0,right:0,
                        height:5,cursor:'row-resize',zIndex:5,
                        background:'transparent',
                      }}
                    />
                  </td>

                  {/* cells */}
                  {Array.from({length:numCols},(_,ci)=>{
                    const sel_ = inSel(ri,ci);
                    const foc  = isFoc(ri,ci);
                    const edit = isEdit(ri,ci);
                    const val  = getCell(ri,ci);
                    const isHdr = ri===0;

                    let bg = isVirt ? '#fefefe' : 'white';
                    if (sel_&&!foc) bg = flash ? '#fff59d' : '#c5d8fe';
                    if (foc&&!edit) bg = flash ? '#fff176' : '#a5c0fc';

                    return (
                      <td
                        key={ci}
                        onMouseDown={e=>onCellMD(e,ri,ci)}
                        onMouseEnter={()=>onCellME(ri,ci)}
                        onDoubleClick={()=>onCellDbl(ri,ci)}
                        style={{
                          height: rh,
                          background: bg,
                          border: foc&&!edit
                            ? '2px solid #1a4fd6'
                            : `1px solid ${sel_?'#93b4f5':'#e2e2e2'}`,
                          padding:0,
                          position:'relative',
                          overflow:'hidden',
                          verticalAlign:'middle',
                        }}
                      >
                        {edit ? (
                          <input
                            ref={inputRef}
                            value={editVal}
                            onChange={e=>setEditVal(e.target.value)}
                            onKeyDown={onInputKey}
                            onBlur={()=>commitEdit()}
                            style={{
                              position:'absolute',inset:0,width:'100%',height:'100%',
                              border:'none',outline:'2px solid #1a4fd6',outlineOffset:-2,
                              padding:'1px 5px',background:'white',boxSizing:'border-box',
                              fontSize:12,zIndex:10,
                              fontWeight:isHdr?600:400,
                              fontFamily:'inherit',
                            }}
                          />
                        ) : (
                          <div style={{
                            padding:'1px 5px',fontSize:12,
                            fontWeight:isHdr?600:400,
                            color: val?(isVirt?'#666':'#111'):'transparent',
                            overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis',
                            lineHeight:`${Math.max(rh-2,12)}px`,
                            height:rh,
                            pointerEvents:'none',
                            userSelect:'none',
                          }}>
                            {val || (isVirt ? '' : '')}
                          </div>
                        )}
                      </td>
                    );
                  })}

                  {/* right stretch */}
                  <td style={{
                    borderBottom:'1px solid #e8e8e8',
                    borderLeft:'1px solid #e2e2e2',
                    background:isVirt?'#fafafa':'white',
                    height:rh,
                  }}/>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Style constants ───────────────────────────────────────────────────────────
const TH_BASE = {
  background:'#efefef', borderRight:'1px solid #ccc', borderBottom:'2px solid #aaa',
  fontSize:11, fontFamily:'monospace', fontWeight:600, color:'#555',
  textAlign:'center', padding:'2px 4px',
  userSelect:'none', whiteSpace:'nowrap', overflow:'hidden',
};
const ROW_NUM_STYLE = {
  background:'#f4f4f4', borderRight:'2px solid #aaa', borderBottom:'1px solid #e2e2e2',
  textAlign:'center', fontSize:11, fontFamily:'monospace',
  padding:'1px 4px', userSelect:'none',
  width:ROW_NUM_W, minWidth:ROW_NUM_W, verticalAlign:'middle',
};

function TBtn({ onClick, label, title, icon, danger }) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        display:'flex',alignItems:'center',gap:3,padding:'2px 7px',
        fontSize:11,borderRadius:3,border:'1px solid transparent',
        cursor:'pointer',background:'transparent',color:danger?'#c0392b':'#333',
      }}
      onMouseEnter={e=>e.currentTarget.style.background=danger?'#fde8e8':'#e0e0e0'}
      onMouseLeave={e=>e.currentTarget.style.background='transparent'}
    >
      {icon}{label}
    </button>
  );
}
function Sep() {
  return <div style={{width:1,height:14,background:'#ccc',margin:'0 3px'}}/>;
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function ExcelEditor() {
  const [sheets,   setSheets]   = useState([]);
  const [active,   setActive]   = useState(null);
  const [rows,     setRows]     = useState([]);
  const [history,  setHistory]  = useState([]);   // undo stack
  const [modified, setModified] = useState(false);
  const [loading,  setLoading]  = useState(false);
  const [saveState,setSave]     = useState('idle');
  const [warnOpen, setWarn]     = useState(true);
  const origRef   = useRef([]);
  const saveRef   = useRef(null);
  const undoRef   = useRef(null);

  useEffect(() => {
    fetch(`${API}/api/excel/sheets`)
      .then(r=>r.json())
      .then(list=>{ setSheets(list); if(list.length) setActive(list[0]); })
      .catch(()=>{});
  }, []);

  useEffect(() => {
    if (!active) return;
    setLoading(true); setModified(false); setHistory([]);
    fetch(`${API}/api/excel/sheet/${encodeURIComponent(active)}`)
      .then(r=>r.json())
      .then(d=>{
        const r = d.rows ?? [];
        setRows(r);
        origRef.current = r.map(row=>[...row]);
        setLoading(false);
      })
      .catch(()=>setLoading(false));
  }, [active]);

  function handleRowsChange(newRows) {
    setHistory(prev => [...prev, rows]);
    setRows(newRows);
    setModified(true);
  }

  function undo() {
    setHistory(prev => {
      if (!prev.length) return prev;
      const prevRows = prev[prev.length - 1];
      setRows(prevRows);
      const isModified = JSON.stringify(prevRows) !== JSON.stringify(origRef.current);
      setModified(isModified);
      return prev.slice(0, -1);
    });
  }

  function switchSheet(name) {
    if (modified && !window.confirm('저장되지 않은 변경이 있습니다. 이동할까요?')) return;
    setActive(name);
  }

  async function save() {
    setSave('saving');
    try {
      const res = await fetch(`${API}/api/excel/sheet/${encodeURIComponent(active)}`, {
        method:'PUT',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({rows}),
      });
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).detail||'저장 실패');
      origRef.current = rows.map(r=>[...r]);
      setModified(false); setSave('saved');
      setTimeout(()=>setSave('idle'), 2500);
    } catch(err) {
      setSave('error');
      alert(`저장 오류: ${err.message}`);
      setTimeout(()=>setSave('idle'), 3000);
    }
  }

  function revert() {
    if (!window.confirm('마지막 저장 상태로 되돌릴까요?')) return;
    setRows(origRef.current.map(r=>[...r]));
    setModified(false);
  }

  // always-current refs for keyboard handler (avoids stale closure)
  saveRef.current = () => { if (modified && saveState !== 'saving') save(); };
  undoRef.current = undo;

  // global keyboard: Ctrl+S, Ctrl+Z
  useEffect(() => {
    function onKey(e) {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === 's') { e.preventDefault(); saveRef.current(); }
      // Ctrl+Z only when not typing in an <input> (let native undo work in inputs)
      if (e.key === 'z' && e.target.tagName !== 'INPUT') { e.preventDefault(); undoRef.current(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const SAVE_COLOR =
    saveState==='saving'?'#9ca3af' : saveState==='saved'?'#059669' :
    saveState==='error' ?'#dc2626' : modified?'#2563eb':'#d1d5db';

  return (
    <div style={{display:'flex',flexDirection:'column',height:'calc(100vh - 106px)',gap:0}}>

      {/* top bar */}
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'8px 0 6px',flexShrink:0}}>
        <div style={{display:'flex',alignItems:'center',gap:8}}>
          <TableProperties size={18} color="#6b7280"/>
          <div>
            <div style={{fontWeight:700,fontSize:16,color:'#111'}}>Excel 직접 편집</div>
            <div style={{fontSize:12,color:'#888'}}>시트 원본 수정 · 열/행 경계 드래그로 크기 조정 · Ctrl+S 저장 · Ctrl+Z 실행취소</div>
          </div>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:8}}>
          {modified&&(
            <button onClick={revert} style={{fontSize:12,color:'#6b7280',textDecoration:'underline',background:'none',border:'none',cursor:'pointer'}}>
              되돌리기
            </button>
          )}
          <button
            onClick={save}
            disabled={!modified||saveState==='saving'}
            style={{
              display:'flex',alignItems:'center',gap:6,padding:'6px 14px',
              borderRadius:8,border:'none',cursor:modified?'pointer':'not-allowed',
              background:SAVE_COLOR,color:'white',fontWeight:600,fontSize:13,
            }}
          >
            {saveState==='saving'
              ? <Loader2 size={14} style={{animation:'spin 1s linear infinite'}}/>
              : <Save size={14}/>}
            {saveState==='saving'?'저장 중...':saveState==='saved'?'저장됨 ✓':saveState==='error'?'오류':'저장'}
          </button>
        </div>
      </div>

      {/* collapsible warning */}
      <div style={{background:'#fffbeb',border:'1px solid #fcd34d',borderRadius:8,marginBottom:6,flexShrink:0}}>
        <button onClick={()=>setWarn(v=>!v)} style={{
          display:'flex',alignItems:'center',gap:6,width:'100%',
          padding:'5px 10px',background:'none',border:'none',cursor:'pointer',
        }}>
          <AlertTriangle size={13} color="#d97706"/>
          <span style={{fontSize:12,fontWeight:600,color:'#92400e',flex:1,textAlign:'left'}}>주의사항</span>
          {warnOpen?<ChevronDown size={12} color="#d97706"/>:<ChevronRight size={12} color="#d97706"/>}
        </button>
        {warnOpen&&(
          <div style={{padding:'0 10px 7px 28px',fontSize:11,color:'#92400e',lineHeight:1.7}}>
            • 수식 셀은 <b>계산된 값</b>으로 표시됩니다. 저장 시 수식이 값으로 대체됩니다.<br/>
            • 저장 전 엑셀 파일을 <b>별도 백업</b>하는 것을 권장합니다.
          </div>
        )}
      </div>

      {/* sheet tabs */}
      <div style={{display:'flex',borderBottom:'2px solid #d1d5db',overflowX:'auto',flexShrink:0}}>
        {sheets.map(s=>(
          <button key={s} onClick={()=>switchSheet(s)} style={{
            padding:'5px 16px',fontSize:13,fontWeight:active===s?700:400,
            borderBottom:active===s?'2px solid #2563eb':'2px solid transparent',
            marginBottom:-2,color:active===s?'#1d4ed8':'#6b7280',
            background:active===s?'white':'transparent',
            border:'none',cursor:'pointer',whiteSpace:'nowrap',
            display:'flex',alignItems:'center',gap:5,
          }}>
            {s}
            {active===s&&modified&&(
              <span style={{width:6,height:6,borderRadius:'50%',background:'#f59e0b',flexShrink:0}}/>
            )}
          </button>
        ))}
      </div>

      {/* grid */}
      <div style={{flex:1,minHeight:0,border:'1px solid #d1d5db',background:'white',overflow:'hidden'}}>
        {loading?(
          <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:'100%',gap:8,color:'#9ca3af'}}>
            <Loader2 size={20} className="animate-spin"/>
            <span style={{fontSize:14}}>시트 로딩 중...</span>
          </div>
        ):(
          <Grid rows={rows} onRowsChange={handleRowsChange}/>
        )}
      </div>
    </div>
  );
}
