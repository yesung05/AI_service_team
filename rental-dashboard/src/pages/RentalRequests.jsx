import { useState } from 'react';
import { Clock } from 'lucide-react';
import { useRental, getRentalItems } from '../context/RentalContext';
import ApprovalModal from '../components/ApprovalModal';
import StatusBadge from '../components/StatusBadge';

export default function RentalRequests() {
  const { rentals, pendingRentals, rejectedLog, approvePending, rejectPending } = useRental();
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('pending');

  // 엑셀에 기록된 항목: 대여중(빈 status), 반납완료(O/△), 거절은 엑셀에 없음
  const active   = rentals.filter(r => !r.status);
  const returned = rentals.filter(r => r.status === 'O' || r.status === '△' || r.status === 'X');

  const tabList = {
    pending:  pendingRentals,
    active,
    returned,
    rejected: rejectedLog,
  };
  const displayList = tabList[filter] ?? [];

  async function handleApprove(pendingId, approvalData) {
    await approvePending(pendingId, approvalData);
    setSelected(null);
  }

  async function handleReject(pendingId, reason) {
    await rejectPending(pendingId, reason);
    setSelected(null);
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">대여 관리</h2>
        <p className="text-sm text-gray-500 mt-0.5">승인 전에는 엑셀에 기록되지 않습니다</p>
      </div>

      {/* 탭 */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit">
        {[
          { key: 'pending',  label: '승인 대기', count: pendingRentals.length, warn: true },
          { key: 'active',   label: '대여 중',   count: active.length },
          { key: 'returned', label: '반납 이력',  count: returned.length },
          { key: 'rejected', label: '거절됨',     count: rejectedLog.length },
        ].map(tab => (
          <button key={tab.key} onClick={() => setFilter(tab.key)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${filter === tab.key ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>
            {tab.label}
            <span className={`text-xs px-1.5 py-0.5 rounded-full font-semibold ${tab.warn && tab.count > 0 ? 'bg-orange-100 text-orange-700' : 'bg-gray-200 text-gray-500'}`}>
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {displayList.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <Clock size={36} className="mx-auto mb-2 opacity-40" />
          <p className="text-sm">항목이 없습니다</p>
        </div>
      ) : (
        <div className="space-y-2">
          {displayList.map((r, idx) => {
            const key = r.pending_id ?? r.id ?? idx;
            const its = getRentalItems(r);
            return (
              <div key={key} className="bg-white border border-gray-200 rounded-xl p-4 flex items-start gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap text-sm">
                    <span className="font-semibold text-gray-900">{r.name}</span>
                    <span className="text-gray-400 text-xs">{r.studentId}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-500 text-xs">{r.department}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-400 text-xs">{r.date}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {its.length > 0 ? its.map(it => (
                      <span key={it.slot} className="inline-flex items-center gap-1 text-xs bg-blue-50 text-blue-700 px-2 py-1 rounded-lg">
                        {it.name}
                        {it.code && <span className="font-mono text-blue-400">({it.code})</span>}
                      </span>
                    )) : (
                      // pending 항목은 item1~4 직접 읽기
                      [r.item1, r.item2, r.item3, r.item4].filter(Boolean).map((name, i) => (
                        <span key={i} className="text-xs bg-blue-50 text-blue-700 px-2 py-1 rounded-lg">{name}</span>
                      ))
                    )}
                  </div>
                  {r.notes && <p className="mt-1 text-xs text-gray-400 truncate">{r.notes}</p>}
                  {filter === 'rejected' && r.reason && (
                    <p className="mt-1 text-xs text-red-400">거절 사유: {r.reason}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  {filter === 'pending' ? (
                    <button onClick={() => setSelected(r)}
                      className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 transition-colors">
                      처리하기
                    </button>
                  ) : filter === 'rejected' ? (
                    <div className="text-right">
                      <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium">거절</span>
                      {r.rejected_at && <p className="text-xs text-gray-400 mt-0.5">{r.rejected_at}</p>}
                    </div>
                  ) : (
                    <StatusBadge status={r.status || '대여중'} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <ApprovalModal
          rental={selected}
          onApprove={handleApprove}
          onReject={(id) => handleReject(id)}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
