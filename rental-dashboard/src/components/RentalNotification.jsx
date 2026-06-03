import { useEffect, useState, useCallback } from 'react';
import { CheckCircle, X } from 'lucide-react';
import { useRental } from '../context/RentalContext';
import ApprovalModal from './ApprovalModal';

// 자동 승인 토스트 카드
function AutoToast({ data, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 7000);
    return () => clearTimeout(t);
  }, []);

  const items = [data.item1, data.item2, data.item3, data.item4].filter(Boolean);

  return (
    <div className="bg-emerald-600 text-white rounded-2xl shadow-xl px-4 py-3 flex items-start gap-3 pointer-events-auto">
      <CheckCircle size={18} className="shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold">자동 승인 완료 — {data.name}</p>
        <p className="text-xs text-emerald-100 mt-0.5">{items.join(', ')}</p>
        {data.reason && (
          <p className="text-xs text-emerald-200 mt-1 italic">"{data.reason}"</p>
        )}
      </div>
      <button onClick={onClose} className="p-0.5 hover:bg-white/20 rounded-lg shrink-0">
        <X size={14} />
      </button>
    </div>
  );
}

export default function RentalNotification() {
  const [queue, setQueue] = useState([]);
  const [current, setCurrent] = useState(null);
  const [autoNotices, setAutoNotices] = useState([]);
  const { loadFromApi, approvePending, rejectPending } = useRental();

  const dismiss = useCallback(() => {
    setQueue(prev => {
      const next = prev.slice(1);
      setCurrent(next[0] ?? null);
      return next;
    });
  }, []);

  useEffect(() => {
    const es = new EventSource('/api/events');

    // 수동 승인 필요
    es.addEventListener('new_rental', async (e) => {
      const rental = JSON.parse(e.data);
      await loadFromApi();
      setQueue(prev => {
        const next = [...prev, rental];
        if (prev.length === 0) setCurrent(rental);
        return next;
      });
    });

    // 자동 승인 완료
    es.addEventListener('auto_approved', async (e) => {
      const data = JSON.parse(e.data);
      await loadFromApi();
      setAutoNotices(prev => [...prev, { ...data, id: Date.now() }]);
    });

    es.onerror = () => {};
    return () => es.close();
  }, [loadFromApi]);

  async function handleApprove(pendingId, approvalData) {
    await approvePending(pendingId, approvalData);
    dismiss();
  }

  async function handleReject(pendingId, reason) {
    await rejectPending(pendingId, reason);
    dismiss();
  }

  return (
    <>
      {/* 자동 승인 토스트 (우상단) */}
      {autoNotices.length > 0 && (
        <div className="fixed top-4 right-4 z-40 flex flex-col gap-2 max-w-sm w-full">
          {autoNotices.map(n => (
            <AutoToast
              key={n.id}
              data={n}
              onClose={() => setAutoNotices(prev => prev.filter(x => x.id !== n.id))}
            />
          ))}
        </div>
      )}

      {/* 수동 승인 모달 (중앙) */}
      {current && (
        <ApprovalModal
          rental={current}
          onApprove={handleApprove}
          onReject={handleReject}
          onClose={dismiss}
        />
      )}
    </>
  );
}
