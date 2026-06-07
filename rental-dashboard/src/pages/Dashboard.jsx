import { useState, useEffect, useRef, useCallback } from 'react';
import { RefreshCw, TrendingUp, Package, CheckCircle, AlertCircle, Clock, Phone, Mail, Send, Power } from 'lucide-react';
import { useRental, getRentalItems } from '../context/RentalContext';
import { calcReturnStatus, getDeadlineText } from '../utils/returnStatus';

const API = 'http://localhost:8000';

function RentalStatusCard() {
  const [status, setStatus] = useState(null);
  const statusRef = useRef(null);

  const persist = useCallback(async (s) => {
    await fetch(`${API}/api/rental-status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s),
    }).catch(() => {});
  }, []);

  const toggle = useCallback(() => {
    setStatus(prev => {
      if (!prev) return prev;
      const next = { ...prev, open: !prev.open };
      statusRef.current = next;
      persist(next);
      return next;
    });
  }, [persist]);

  useEffect(() => {
    fetch(`${API}/api/rental-status`)
      .then(r => r.json())
      .then(d => { setStatus(d); statusRef.current = d; })
      .catch(() => {});

    const es = new EventSource(`${API}/api/events`);
    es.addEventListener('rental_status', e => {
      const d = JSON.parse(e.data);
      setStatus(prev => prev ? { ...prev, open: d.open, ...(d.reason ? { reason: d.reason } : {}) } : prev);
    });
    return () => es.close();
  }, []);

  if (!status) return null;

  return (
    <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${status.open ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
      <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${status.open ? 'bg-emerald-100' : 'bg-red-100'}`}>
        <Power size={16} className={status.open ? 'text-emerald-600' : 'text-red-500'} />
      </div>
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-bold ${status.open ? 'text-emerald-800' : 'text-red-800'}`}>
          대여 {status.open ? '가능' : '불가'}
        </p>
        {!status.open && (
          <p className="text-xs text-red-600 truncate">{status.reason}</p>
        )}
      </div>
      <button
        onClick={toggle}
        className={`relative w-12 h-6 rounded-full transition-colors duration-200 focus:outline-none shrink-0 ${status.open ? 'bg-emerald-500' : 'bg-gray-300'}`}
      >
        <span className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200 ${status.open ? 'translate-x-6' : 'translate-x-0'}`} />
      </button>
    </div>
  );
}

function StatCard({ icon: Icon, label, value, color }) {
  const colors = {
    blue:   'bg-blue-50   text-blue-700   border-blue-100',
    green:  'bg-green-50  text-green-700  border-green-100',
    red:    'bg-red-50    text-red-700    border-red-100',
    orange: 'bg-orange-50 text-orange-700 border-orange-100',
  };
  return (
    <div className={`rounded-xl border p-5 flex items-center gap-4 ${colors[color]}`}>
      <div className="p-2.5 rounded-lg bg-white/60"><Icon size={22} /></div>
      <div>
        <p className="text-2xl font-bold">{value}</p>
        <p className="text-sm font-medium opacity-80">{label}</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { stats, rentals, loaded, useApi, loadFromApi, updateRentalStatus, autoApprove } = useRental();
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [returning, setReturning] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [emailState, setEmailState] = useState(null);
  const [autoNotice, setAutoNotice] = useState(null); // 자동 승인 알림 // null | 'sending' | { sent, skipped, errors }

  const activeRentals = rentals.filter(r => !r.status);
  const byMonth = rentals.reduce((acc, r) => {
    const m = r.date?.slice(0, 7);
    if (m) acc[m] = (acc[m] || 0) + 1;
    return acc;
  }, {});
  const months = Object.entries(byMonth).sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
  const maxCount = Math.max(...months.map(m => m[1]), 1);

  function requestReturn(rental) {
    setConfirmTarget({ rental, status: calcReturnStatus(rental) });
  }

  function toggleSelect(id) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === activeRentals.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(activeRentals.map(r => r.id)));
    }
  }

  async function sendEmails(all = false) {
    setEmailState('sending');
    try {
      const body = all
        ? { all: true }
        : { rental_ids: [...selectedIds] };
      const res = await fetch('/api/email/send-return-notice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      setEmailState(data);
    } catch (e) {
      setEmailState({ ok: false, sent: 0, skipped: 0, errors: [{ error: e.message }] });
    }
  }

  async function confirmReturn() {
    if (!confirmTarget) return;
    setReturning(true);
    await updateRentalStatus(confirmTarget.rental.id, confirmTarget.status, null);
    setConfirmTarget(null);
    setReturning(false);
  }

  if (!loaded) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-400">
        <RefreshCw size={24} className="animate-spin mr-2" />
        <span className="text-sm">데이터 불러오는 중...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 헤더 */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">대시보드</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            한울타리 총학생회 빌려드립니다 현황
            {!useApi && <span className="ml-2 text-orange-500 text-xs">(API 서버 연결 필요)</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {autoApprove && (
            <span className="flex items-center gap-1.5 text-xs bg-purple-100 text-purple-700 px-2.5 py-1.5 rounded-lg font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-purple-500 animate-pulse" />
              자동 승인 ON
            </span>
          )}
          <button onClick={loadFromApi}
            className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors">
            <RefreshCw size={14} /> 새로고침
          </button>
        </div>
      </div>

      {/* 대여 운영 상태 */}
      <RentalStatusCard />

      {/* 통계 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon={TrendingUp}  label="전체 대여"  value={stats.total}      color="blue"   />
        <StatCard icon={CheckCircle} label="반납 완료"  value={stats.returned}   color="green"  />
        <StatCard icon={AlertCircle} label="미반납"     value={stats.unreturned} color="red"    />
        <StatCard icon={Package}     label="대여 중"    value={stats.active}     color="orange" />
      </div>

      {/* 승인 대기 배너 */}
      {stats.pending > 0 && (
        <div className="flex items-center gap-3 bg-orange-50 border border-orange-200 rounded-xl px-4 py-3">
          <Clock size={18} className="text-orange-500 shrink-0" />
          <p className="text-sm text-orange-800">
            <span className="font-semibold">{stats.pending}건</span>의 승인 대기 신청이 있습니다.
          </p>
          <a href="/requests" className="ml-auto text-xs font-semibold text-orange-600 hover:underline shrink-0">확인하기 →</a>
        </div>
      )}

      {/* 현재 대여 중 목록 + 반납 처리 */}
      <div className="bg-white rounded-xl border border-gray-200">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-900">
            현재 대여 중
            <span className="ml-2 text-xs font-normal text-gray-400">{activeRentals.length}건</span>
          </h3>
          {activeRentals.length > 0 && (
            <div className="flex items-center gap-2">
              {selectedIds.size > 0 && (
                <button
                  onClick={() => sendEmails(false)}
                  disabled={emailState === 'sending'}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-60 transition-colors"
                >
                  <Send size={12} /> 선택 {selectedIds.size}명 발송
                </button>
              )}
              <button
                onClick={() => sendEmails(true)}
                disabled={emailState === 'sending'}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 transition-colors"
              >
                <Mail size={12} /> {emailState === 'sending' ? '발송 중...' : '전체 발송'}
              </button>
            </div>
          )}
        </div>
        {activeRentals.length === 0 ? (
          <div className="py-10 text-center text-gray-400 text-sm">대여 중인 물품이 없습니다</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {activeRentals.map(r => {
              const its = getRentalItems(r);
              const checked = selectedIds.has(r.id);
              return (
                <div key={r.id} className={`flex items-center gap-4 px-5 py-3 ${checked ? 'bg-blue-50' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSelect(r.id)}
                    className="w-4 h-4 accent-blue-600 shrink-0 cursor-pointer"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-medium text-gray-900">{r.name}</span>
                      <span className="text-gray-400 text-xs">{r.studentId}</span>
                      <span className="text-gray-300">·</span>
                      <span className="text-gray-500 text-xs">{r.department}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {its.map(it => (
                        <span key={it.slot} className="text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-lg">
                          {it.name}{it.code && <span className="font-mono ml-1 text-blue-400">({it.code})</span>}
                        </span>
                      ))}
                      <span className="text-xs text-gray-400 ml-1">
                        <Clock size={10} className="inline mr-0.5" />{getDeadlineText(r)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a href={`tel:${r.phone}`} className="p-1.5 text-gray-400 hover:text-blue-500 hover:bg-blue-50 rounded-lg transition-colors">
                      <Phone size={14} />
                    </a>
                    <button
                      onClick={() => requestReturn(r)}
                      className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 transition-colors"
                    >
                      반납
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 월별 차트 */}
      {months.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <h3 className="text-sm font-semibold text-gray-900 mb-4">월별 대여 현황</h3>
          <div className="flex items-end gap-2 h-32">
            {months.map(([month, count]) => (
              <div key={month} className="flex-1 flex flex-col items-center gap-1">
                <span className="text-xs text-gray-500 font-medium">{count}</span>
                <div className="w-full bg-blue-500 rounded-t" style={{ height: `${(count / maxCount) * 100}px` }} />
                <span className="text-[10px] text-gray-400">{month.slice(5)}월</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 이메일 발송 결과 */}
      {emailState && emailState !== 'sending' && (
        <div className={`fixed bottom-5 right-5 z-50 rounded-2xl shadow-xl px-5 py-4 max-w-sm text-sm ${emailState.ok ? 'bg-emerald-600 text-white' : 'bg-red-500 text-white'}`}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-semibold">
                {emailState.ok ? `이메일 발송 완료 ✓` : '발송 실패'}
              </p>
              <p className="text-xs opacity-80 mt-0.5">
                성공 {emailState.sent}건
                {emailState.skipped > 0 && ` · 건너뜀 ${emailState.skipped}건 (이메일 없음)`}
              </p>
            </div>
            <button onClick={() => { setEmailState(null); setSelectedIds(new Set()); }}
              className="p-1 hover:bg-white/20 rounded-lg shrink-0">✕</button>
          </div>
        </div>
      )}

      {/* 반납 확인 모달 */}
      {confirmTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full">
            <h3 className="font-bold text-gray-900">반납 처리 확인</h3>
            <div className="mt-3 space-y-1 text-sm text-gray-600">
              <p>신청자: <strong>{confirmTarget.rental.name}</strong></p>
              <p>물품: {getRentalItems(confirmTarget.rental).map(i => i.name).join(', ')}</p>
              <p>마감: {getDeadlineText(confirmTarget.rental)}</p>
            </div>
            <div className={`mt-4 px-4 py-3 rounded-xl text-sm font-semibold text-center ${
              confirmTarget.status === 'O' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
            }`}>
              {confirmTarget.status === 'O' ? '✓  정상 반납 (O) — 마감 시간 이내' : '△  지각 반납 (△) — 마감 시간 초과'}
            </div>
            <div className="flex gap-2 mt-4">
              <button onClick={() => setConfirmTarget(null)} disabled={returning}
                className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-xl text-sm font-medium">
                취소
              </button>
              <button onClick={confirmReturn} disabled={returning}
                className={`flex-1 py-2.5 text-white rounded-xl text-sm font-semibold disabled:opacity-60 ${
                  confirmTarget.status === 'O' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-500 hover:bg-amber-600'
                }`}>
                {returning ? '처리 중...' : confirmTarget.status === 'O' ? '정상 반납' : '지각 반납'} 처리
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
