import { useState, useEffect, useRef } from 'react';
import { X, Package, DollarSign, IdCard, User, CheckCircle, XCircle, Camera, ScanLine, Loader2, RotateCcw } from 'lucide-react';
import { useRental, getRentalItems } from '../context/RentalContext';

const DEPOSIT_OPTIONS = [
  { value: '10000', label: '기본 (1만원)' },
  { value: 'custom', label: '기타' },
  { value: '0',     label: '없음' },
];
const ID_OPTIONS = ['운전면허증', '주민등록증', '학생증', '기타'];

/** 모든 대여 이력에서 코드별 누적 사용 횟수 계산 */
function getCodeCounts(rentals) {
  const counts = {};
  for (const r of rentals) {
    [r.itemCode1, r.itemCode2, r.itemCode3, r.itemCode4]
      .filter(Boolean)
      .forEach(c => { counts[c] = (counts[c] ?? 0) + 1; });
  }
  return counts;
}

/** 현재 대여 중인 코드 집합 */
function getRentedCodes(rentals) {
  const out = new Set();
  for (const r of rentals) {
    if (r.status === 'O' || r.status === '△') continue;
    [r.itemCode1, r.itemCode2, r.itemCode3, r.itemCode4]
      .filter(Boolean)
      .forEach(c => out.add(c));
  }
  return out;
}

/** 물품명에서 괄호 제거: "보조배터리(8Pin)" → "보조배터리" */
function stripParenthetical(name) {
  return name.replace(/\s*\(.*?\)\s*$/, '').trim();
}

/** 물품명에서 괄호 안 텍스트 추출: "보조배터리(8Pin)" → "8pin" */
function extractParen(name) {
  const m = name.match(/\(([^)]+)\)/);
  return m ? m[1].toLowerCase() : '';
}

/**
 * 물품명에 맞는 재고 코드 목록 반환.
 * 1. 괄호 제거 후 카테고리명 매칭
 * 2. 괄호 정보가 있으면 코드 접두사로 추가 필터링
 *    예) 보조배터리(8Pin) → 보조배터리 카테고리 내 8Pin-* 코드만
 *        보조배터리(Type C) → 보조배터리 카테고리 내 CType-* 코드만
 */
function getAvailableCodes(itemName, items, rentedCodes) {
  const base  = stripParenthetical(itemName);
  const paren = extractParen(itemName);

  const cat = Object.keys(items).find(c => {
    const catBase = stripParenthetical(c);
    return catBase === base || c === itemName
      || base.includes(catBase) || catBase.includes(base);
  });

  if (!cat) return [];

  let codes = items[cat];

  // 괄호 타입으로 코드 접두사 필터링 (보조배터리 등 혼합 카테고리 대응)
  if (paren) {
    let filtered = codes;
    if (paren.includes('8pin') || paren.includes('8핀')) {
      filtered = codes.filter(c => c.toLowerCase().startsWith('8pin'));
    } else if (paren.includes('type c') || paren.includes('ctype') || paren.includes('c타입')) {
      filtered = codes.filter(c => c.toLowerCase().startsWith('ctype'));
    }
    // 필터 결과가 있으면 사용, 없으면 전체 반환
    if (filtered.length > 0) codes = filtered;
  }

  return codes.filter(c => !rentedCodes.has(c));
}

/**
 * ApprovalModal
 * Props:
 *   rental  — { id, name, studentId, college, department, phone, email, date, item1~4, ... }
 *   onApprove(rentalId, { status, notes, codes, manager })
 *   onReject(rentalId, reason)
 *   onClose()
 */
export default function ApprovalModal({ rental, onApprove, onReject, onClose }) {
  const { items, rentals, managers, lateList } = useRental();
  const rentedCodes = getRentedCodes(rentals);
  const codeCounts  = getCodeCounts(rentals);

  // 오늘 당직자 조회 → 드롭다운 맨 위로 정렬
  const [sortedManagers, setSortedManagers] = useState(managers);
  useEffect(() => {
    fetch('/api/schedule')
      .then(r => r.json())
      .then(schedule => {
        const dayName = ['일','월','화','수','목','금','토'][new Date().getDay()];
        const todayManagers = schedule[dayName] ?? [];
        const sorted = [
          ...todayManagers.filter(m => managers.includes(m)),
          ...managers.filter(m => !todayManagers.includes(m)),
        ];
        const result = sorted.length ? sorted : managers;
        setSortedManagers(result);
        setManager(prev => prev || result[0] || '');
      })
      .catch(() => {
        setSortedManagers(managers);
        setManager(prev => prev || managers[0] || '');
      });
  }, [managers]);

  // 지각 이력: studentId 일치하는 항목 전체
  const lateHistory = (lateList || []).filter(
    e => String(e.studentId).trim() === String(rental.studentId || '').trim()
  );

  const today = new Date();
  const dayName = ['일','월','화','수','목','금','토'][today.getDay()];
  const hour = today.getHours();

  // 물품 슬롯 (item1~4 중 값 있는 것)
  const itemSlots = [
    rental.item1, rental.item2, rental.item3, rental.item4,
  ].map((name, i) => ({ slot: i + 1, name })).filter(s => s.name);

  const [mode, setMode] = useState('approve');
  const [deposit, setDeposit] = useState('10000');
  const [customDeposit, setCustomDeposit] = useState('');
  const [idType, setIdType] = useState('');
  const [customIdType, setCustomIdType] = useState('');
  const [manager, setManager] = useState('');
  const [codes, setCodes] = useState({ itemCode1: '', itemCode2: '', itemCode3: '', itemCode4: '' });
  const [rejectReason, setRejectReason] = useState('');
  const [scanSlot, setScanSlot] = useState(null);
  const [streaming, setStreaming] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [scanResult, setScanResult] = useState('');
  const [scanError, setScanError] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // 컴포넌트 언마운트 시 스트림 정리
  useEffect(() => {
    return () => { streamRef.current?.getTracks().forEach(t => t.stop()); };
  }, []);

  function setCode(slot, val) {
    setCodes(prev => ({ ...prev, [`itemCode${slot}`]: val }));
  }

  async function openScanner(slot) {
    setScanSlot(slot);
    setScanResult('');
    setScanError('');
    // 모달이 렌더된 뒤 카메라 시작
    setTimeout(() => startCamera(), 100);
  }

  function closeScanner() {
    stopCamera();
    setScanSlot(null);
    setScanResult('');
    setScanError('');
  }

  async function startCamera() {
    setScanError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setStreaming(true);
    } catch {
      setScanError('카메라 접근 권한이 없습니다. 브라우저 설정을 확인하세요.');
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setStreaming(false);
  }

  async function captureAndRecognize() {
    if (!videoRef.current || !streaming) return;
    setCapturing(true);
    setScanError('');
    setScanResult('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      canvas.getContext('2d').drawImage(videoRef.current, 0, 0);
      const base64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];

      const slotName = itemSlots.find(s => s.slot === scanSlot)?.name || '';
      const validCodes = getAvailableCodes(slotName, items, rentedCodes);

      const res = await fetch('/api/scan-item-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: base64, valid_codes: validCodes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || '인식 실패');

      if (data.code) {
        setScanResult(data.code);
      } else {
        setScanError('코드를 인식하지 못했습니다. 라벨이 잘 보이게 다시 시도해주세요.');
      }
    } catch (e) {
      setScanError(e.message || '오류가 발생했습니다.');
    } finally {
      setCapturing(false);
    }
  }

  function applyResult() {
    if (scanResult && scanSlot) {
      setCode(scanSlot, scanResult);
      closeScanner();
    }
  }

  function handleApprove() {
    const depositAmount = deposit === 'custom' ? Number(customDeposit) : Number(deposit);
    const resolvedIdType = idType === '기타' ? (customIdType.trim() || '기타') : idType;
    const pendingId = rental.pending_id;
    onApprove(pendingId ?? rental.id, {
      deposit: depositAmount,
      idType: resolvedIdType,
      manager,
      codes,
    }, !!pendingId);
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">

        {/* 헤더 */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 shrink-0">
          <div>
            <h3 className="font-bold text-gray-900">대여 승인 / 거절</h3>
            <p className="text-xs text-gray-400 mt-0.5">신청번호 {rental.id}</p>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors">
            <X size={16} />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          {/* 신청자 정보 */}
          <div className="px-5 py-4 bg-gray-50 border-b border-gray-100">
            <p className="text-xs font-semibold text-gray-500 mb-2.5">신청자 정보</p>
            <div className="grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm">
              {[
                ['학부', rental.college],
                ['학과', rental.department],
                ['학번', rental.studentId],
                ['이름', rental.name],
                ['전화번호', rental.phone],
                ['이메일', rental.email],
                ['신청일', rental.date],
              ].map(([k, v]) => v ? (
                <div key={k} className="flex gap-1.5 min-w-0">
                  <span className="text-gray-400 shrink-0">{k}</span>
                  <span className="font-medium text-gray-900 truncate">{v}</span>
                </div>
              ) : null)}
            </div>
          </div>

          {/* AI 판단 이유 (Zapier ChatGPT가 수동 검토 결정 시) */}
          {rental.ai_reason && (
            <div className="px-5 py-2.5 bg-blue-50 border-b border-blue-100 flex items-start gap-2">
              <span className="text-blue-500 text-xs font-bold shrink-0 mt-0.5">AI</span>
              <p className="text-xs text-blue-700 italic">"{rental.ai_reason}"</p>
            </div>
          )}

          {/* 지각 이력 경고 */}
          {lateHistory.length > 0 && (
            <div className="px-5 py-3 bg-amber-50 border-b border-amber-200">
              <p className="text-xs font-bold text-amber-800 mb-2">
                ⚠️ 지각 이력 {lateHistory.length}건
              </p>
              <div className="space-y-1.5">
                {lateHistory.map((e, i) => (
                  <div key={i} className="flex gap-2 text-xs text-amber-700 bg-amber-100 rounded-lg px-3 py-2">
                    <span className="font-medium shrink-0">{e.name}</span>
                    {e.phone && <span className="text-amber-500 shrink-0">{e.phone}</span>}
                    {e.notes && <span className="text-amber-600 truncate">— {e.notes}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 물품 + 코드 선택 */}
          <div className="px-5 py-4 border-b border-gray-100">
            <p className="text-xs font-semibold text-gray-500 mb-3">신청 물품 및 코드 배정</p>
            <div className="space-y-2.5">
              {itemSlots.map(({ slot, name }) => {
                const available = getAvailableCodes(name, items, rentedCodes);
                // 추천 코드: 대여 가능 중 누적 횟수 최소
                const recommended = available.length > 0
                  ? available.reduce((a, b) =>
                      (codeCounts[a] ?? 0) <= (codeCounts[b] ?? 0) ? a : b)
                  : null;
                const selectedCode = codes[`itemCode${slot}`];
                return (
                  <div key={slot} className="flex items-center gap-2.5">
                    <div className="flex-1 flex items-center gap-2 bg-blue-50 rounded-lg px-3 py-2 min-w-0">
                      <Package size={13} className="text-blue-500 shrink-0" />
                      <span className="text-sm font-medium text-gray-800 truncate">{name}</span>
                      <span className="text-xs text-blue-400 ml-auto shrink-0">물품{slot}</span>
                    </div>
                    {mode === 'approve' && (
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openScanner(slot)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-gray-100 text-gray-600 hover:bg-blue-50 hover:text-blue-700 transition-colors"
                        >
                          <Camera size={12} />
                          카메라 스캔
                        </button>
                        <select
                          value={selectedCode}
                          onChange={e => setCode(slot, e.target.value)}
                          className="w-32 px-2 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                        >
                          <option value="">코드 선택</option>
                          {available.length === 0
                            ? <option disabled value="">재고 없음</option>
                            : available.map(c => (
                                <option key={c} value={c}>
                                  {c === recommended ? `★ ${c}` : c}
                                </option>
                              ))
                          }
                        </select>
                        {recommended && (
                          <span className="text-xs text-blue-500 font-semibold">
                            ★ 추천 {recommended} ({codeCounts[recommended] ?? 0}회)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 승인 / 거절 모드 */}
          <div className="px-5 py-4 space-y-4">
            <div className="flex gap-2">
              <button onClick={() => setMode('approve')}
                className={`flex-1 py-2 rounded-xl text-sm font-semibold transition-colors ${mode === 'approve' ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                승인
              </button>
              <button onClick={() => setMode('reject')}
                className={`flex-1 py-2 rounded-xl text-sm font-semibold transition-colors ${mode === 'reject' ? 'bg-red-500 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                거절
              </button>
            </div>

            {mode === 'approve' && (
              <div className="space-y-4">
                {/* 보증금 */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 mb-2">
                    <DollarSign size={12} /> 보증금
                  </label>
                  <div className="flex gap-2">
                    {DEPOSIT_OPTIONS.map(opt => (
                      <button key={opt.value} onClick={() => setDeposit(opt.value)}
                        className={`flex-1 py-1.5 rounded-lg text-sm border transition-colors ${deposit === opt.value ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {deposit === 'custom' && (
                    <input type="number" value={customDeposit} onChange={e => setCustomDeposit(e.target.value)}
                      placeholder="금액 (원)"
                      className="mt-2 w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  )}
                </div>

                {/* 신분증 */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 mb-2">
                    <IdCard size={12} /> 신분증
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ID_OPTIONS.map(opt => (
                      <button key={opt} onClick={() => setIdType(opt)}
                        className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${idType === opt ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}>
                        {opt}
                      </button>
                    ))}
                  </div>
                  {idType === '기타' && (
                    <input
                      value={customIdType}
                      onChange={e => setCustomIdType(e.target.value)}
                      placeholder="신분증 종류 직접 입력 (예: 체크카드, 여권 등)"
                      className="mt-2 w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                      autoFocus
                    />
                  )}
                </div>

                {/* 담당자 */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 mb-2">
                    <User size={12} /> 담당자
                    <span className="text-blue-500 font-normal ml-1">({dayName}요일 {hour}시 기준)</span>
                  </label>
                  <select value={manager} onChange={e => setManager(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                    {sortedManagers.map((m, i) => (
                      <option key={m} value={m}>
                        {m}{i === 0 && sortedManagers.length > 1 ? ' ★ 오늘 당직' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {mode === 'reject' && (
              <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)}
                placeholder="거절 사유 (선택)" rows={3}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
            )}
          </div>
        </div>

        {scanSlot && (
          <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden">

              {/* 헤더 */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
                <div>
                  <p className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <ScanLine size={16} className="text-blue-600" />
                    물품 번호 카메라 인식
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    물품{scanSlot} — {itemSlots.find(s => s.slot === scanSlot)?.name}
                  </p>
                </div>
                <button onClick={closeScanner} className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors">
                  <X size={16} />
                </button>
              </div>

              <div className="p-5 space-y-4">

                {/* 카메라 뷰 */}
                <div className="relative rounded-xl overflow-hidden bg-black aspect-video">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                    style={{ display: streaming ? 'block' : 'none' }}
                  />
                  {/* 스캔 가이드라인 */}
                  {streaming && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="border-2 border-blue-400 rounded-lg w-56 h-14 opacity-80" />
                    </div>
                  )}
                  {/* 카메라 대기 화면 */}
                  {!streaming && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                      <Camera size={32} className="text-gray-500" />
                      <p className="text-gray-400 text-sm">카메라 대기 중...</p>
                    </div>
                  )}
                  {/* 캡처 중 오버레이 */}
                  {capturing && (
                    <div className="absolute inset-0 bg-white/70 flex flex-col items-center justify-center gap-2">
                      <Loader2 size={28} className="text-blue-600 animate-spin" />
                      <p className="text-sm font-semibold text-blue-700">AI 분석 중...</p>
                    </div>
                  )}
                </div>

                {/* 오류 메시지 */}
                {scanError && (
                  <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{scanError}</p>
                )}

                {/* 인식 결과 */}
                {scanResult && (
                  <div className="flex items-center gap-3 bg-green-50 border border-green-200 rounded-xl px-4 py-3">
                    <CheckCircle size={18} className="text-green-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-green-600 font-semibold">인식 완료</p>
                      <p className="text-base font-bold text-gray-900 tracking-wide">{scanResult}</p>
                    </div>
                  </div>
                )}

                {/* 버튼 영역 */}
                {!scanResult ? (
                  <div className="flex gap-2">
                    {!streaming ? (
                      <button
                        type="button"
                        onClick={startCamera}
                        className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <Camera size={14} /> 카메라 시작
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={captureAndRecognize}
                        disabled={capturing}
                        className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5"
                      >
                        {capturing
                          ? <><Loader2 size={14} className="animate-spin" /> 분석 중...</>
                          : <><Camera size={14} /> 촬영 &amp; 인식</>
                        }
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={closeScanner}
                      className="px-4 py-2.5 rounded-xl bg-gray-100 text-gray-700 text-sm font-medium hover:bg-gray-200 transition-colors"
                    >
                      닫기
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => { setScanResult(''); setScanError(''); }}
                      className="flex-1 py-2.5 rounded-xl bg-gray-100 text-gray-700 text-sm font-medium hover:bg-gray-200 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw size={14} /> 다시 찍기
                    </button>
                    <button
                      type="button"
                      onClick={applyResult}
                      className="flex-1 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold hover:bg-green-700 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle size={14} /> 적용하기
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 버튼 */}
        <div className="px-5 pb-5 pt-2 flex gap-2 border-t border-gray-100 shrink-0">
          <button onClick={onClose}
            className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-xl text-sm font-medium hover:bg-gray-200 transition-colors">
            나중에
          </button>
          {mode === 'approve' ? (
            <button onClick={handleApprove} disabled={!idType || !manager || (idType === '기타' && !customIdType.trim())}
              className="flex-1 py-2.5 bg-green-600 text-white rounded-xl text-sm font-semibold hover:bg-green-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5">
              <CheckCircle size={14} /> 승인하기
            </button>
          ) : (
            <button onClick={() => onReject(rental.pending_id ?? rental.id, rejectReason)}
              className="flex-1 py-2.5 bg-red-500 text-white rounded-xl text-sm font-semibold hover:bg-red-600 transition-colors flex items-center justify-center gap-1.5">
              <XCircle size={14} /> 거절하기
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
