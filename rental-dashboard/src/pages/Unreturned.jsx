import { useState } from 'react';
import { AlertTriangle, CheckCircle, Phone, Clock, Send } from 'lucide-react';
import { useRental, getRentalItems } from '../context/RentalContext';
import { calcReturnStatus, getDeadlineText } from '../utils/returnStatus';

export default function Unreturned() {
  const { rentals, updateRentalStatus, restoreRental } = useRental();
  const [confirmTarget, setConfirmTarget] = useState(null);

  const activeRentals    = rentals.filter(r => !r.status);
  const xRentals         = rentals.filter(r => r.status === 'X');
  const lateRentals      = rentals.filter(r => r.status === '△');
  const returnedRentals  = rentals.filter(r => r.status === 'O');
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState(null);

  async function sendNow(stages) {
    setSending(true);
    try {
      const res = await fetch('/api/escalation/send-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stages }),
      });
      const data = await res.json();
      setSendResult(data);
      setTimeout(() => setSendResult(null), 4000);
    } catch (e) {
      setSendResult({ ok: false, error: e.message });
    }
    setSending(false);
  }

  function requestReturn(rental) {
    setConfirmTarget({ rental, status: calcReturnStatus(rental) });
  }

  async function confirmReturn() {
    await updateRentalStatus(confirmTarget.rental.id, confirmTarget.status, null);
    setConfirmTarget(null);
  }

  async function markUnreturned(id) {
    await updateRentalStatus(id, 'X', null);
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">미반납 관리</h2>
        <p className="text-sm text-gray-500 mt-0.5">반납 처리 시 현재 시각 기준으로 O / △ 자동 판정</p>
      </div>

      {/* 에스컬레이션 즉시 전송 */}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-3">
        <span className="text-sm font-medium text-gray-700 mr-1">연체 알림 즉시 발송:</span>
        {[
          { label: '1단계', stages: [1], color: 'bg-amber-500 hover:bg-amber-600' },
          { label: '2·3단계', stages: [2,3], color: 'bg-red-500 hover:bg-red-600' },
          { label: '전체', stages: [1,2,3], color: 'bg-gray-700 hover:bg-gray-800' },
        ].map(btn => (
          <button key={btn.label} onClick={() => sendNow(btn.stages)} disabled={sending}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors ${btn.color}`}>
            <Send size={11} /> {btn.label}
          </button>
        ))}
        {sendResult && (
          <span className={`text-xs font-medium px-2 py-1 rounded-lg ${sendResult.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
            {sendResult.ok ? `✓ ${sendResult.sent}명 발송` : '발송 실패'}
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: '대여 중',    value: activeRentals.length, color: 'text-blue-700',  bg: 'bg-blue-50  border-blue-100' },
          { label: '미반납 (X)', value: xRentals.length,      color: 'text-red-700',   bg: 'bg-red-50   border-red-100' },
          { label: '지각 (△)',   value: lateRentals.length,   color: 'text-amber-700', bg: 'bg-amber-50 border-amber-100' },
        { label: '반납 완료 (O)', value: returnedRentals.length, color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-100' },
        ].map(s => (
          <div key={s.label} className={`rounded-xl border p-4 text-center ${s.bg}`}>
            <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
            <p className="text-xs text-gray-500 mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      <Section title="대여 중" items={activeRentals} emptyMsg="대여 중인 물품이 없습니다">
        {r => (
          <RentalRow key={r.id} rental={r}>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <span className="text-xs text-gray-400">
                <Clock size={11} className="inline mr-0.5" />{getDeadlineText(r)}
              </span>
              <div className="flex gap-1.5">
                <button onClick={() => requestReturn(r)}
                  className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 transition-colors">
                  반납 처리
                </button>
                <button onClick={() => markUnreturned(r.id)}
                  className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg text-xs font-medium hover:bg-red-200 transition-colors">
                  미반납
                </button>
              </div>
            </div>
          </RentalRow>
        )}
      </Section>

      <Section title="미반납 (X)" items={xRentals} emptyMsg={null}>
        {r => (
          <RentalRow key={r.id} rental={r} highlight="red">
            <div className="flex flex-col gap-1.5 shrink-0">
              <button onClick={() => requestReturn(r)}
                className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 transition-colors">
                반납 처리
              </button>
              <button onClick={() => restoreRental(r.id)}
                className="px-3 py-1.5 bg-gray-100 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-200 transition-colors">
                대여중으로 복구
              </button>
            </div>
          </RentalRow>
        )}
      </Section>

      <Section title="지각 반납 (△)" items={lateRentals} emptyMsg={null}>
        {r => (
          <RentalRow key={r.id} rental={r} highlight="amber">
            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="text-xs text-amber-600 font-medium">지각 반납</span>
              <button onClick={() => updateRentalStatus(r.id, 'O', null)}
                className="px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded-lg text-xs font-medium hover:bg-emerald-200 transition-colors">
                정상 반납(O) 처리
              </button>
              <button onClick={() => restoreRental(r.id)}
                className="px-3 py-1.5 bg-gray-100 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-200 transition-colors">
                대여중으로 복구
              </button>
            </div>
          </RentalRow>
        )}
      </Section>

      <Section title="반납 완료 (O)" items={returnedRentals} emptyMsg={null}>
        {r => (
          <RentalRow key={r.id} rental={r} highlight={null}>
            <button onClick={() => restoreRental(r.id)}
              className="px-3 py-1.5 bg-gray-100 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-200 transition-colors shrink-0">
              대여중으로 복구
            </button>
          </RentalRow>
        )}
      </Section>

      {confirmTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full">
            <h3 className="font-bold text-gray-900">반납 처리 확인</h3>
            <div className="mt-3 space-y-1 text-sm text-gray-600">
              <p>신청자: <strong>{confirmTarget.rental.name}</strong></p>
              <p>대여일: {confirmTarget.rental.date}</p>
              <p>마감: {getDeadlineText(confirmTarget.rental)}</p>
            </div>
            <div className={`mt-4 px-4 py-3 rounded-xl text-sm font-semibold text-center ${
              confirmTarget.status === 'O' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
            }`}>
              {confirmTarget.status === 'O' ? '✓  정상 반납 (O) — 마감 시간 이내' : '△  지각 반납 (△) — 마감 시간 초과'}
            </div>
            <div className="flex gap-2 mt-4">
              <button onClick={() => setConfirmTarget(null)} className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-xl text-sm">취소</button>
              <button onClick={confirmReturn}
                className={`flex-1 py-2.5 text-white rounded-xl text-sm font-semibold ${confirmTarget.status === 'O' ? 'bg-emerald-600' : 'bg-amber-500'}`}>
                {confirmTarget.status === 'O' ? '정상 반납' : '지각 반납'} 처리
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, items, emptyMsg, children }) {
  if (items.length === 0 && !emptyMsg) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold text-gray-700 mb-2">
        {title} <span className="text-gray-400 font-normal">({items.length})</span>
      </h3>
      {items.length === 0 ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 text-center">
          <CheckCircle size={24} className="mx-auto text-emerald-500 mb-1.5" />
          <p className="text-sm text-emerald-700 font-medium">{emptyMsg}</p>
        </div>
      ) : (
        <div className="space-y-2">{items.map(r => children(r))}</div>
      )}
    </div>
  );
}

function RentalRow({ rental, highlight, children }) {
  const items = getRentalItems(rental);
  const border = { red: 'border-red-100', amber: 'border-amber-100' }[highlight] ?? 'border-gray-200';
  return (
    <div className={`bg-white border ${border} rounded-xl p-4 flex items-start gap-4`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          {highlight === 'red' && <AlertTriangle size={13} className="text-red-500 shrink-0" />}
          <span className="font-semibold text-gray-900 text-sm">{rental.name}</span>
          <span className="text-xs text-gray-400">{rental.studentId} · {rental.department}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {items.map(it => (
            <span key={it.slot} className="text-xs bg-gray-100 text-gray-700 px-2 py-0.5 rounded-lg">
              {it.name}{it.code && <span className="font-mono text-gray-400 ml-1">({it.code})</span>}
            </span>
          ))}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <a href={`tel:${rental.phone}`} className="text-xs text-blue-500 hover:underline flex items-center gap-0.5">
            <Phone size={10} /> {rental.phone}
          </a>
          <span className="text-xs text-gray-400">{rental.date}</span>
        </div>
      </div>
      {children}
    </div>
  );
}
