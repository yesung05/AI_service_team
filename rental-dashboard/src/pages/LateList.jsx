import { useState } from 'react';
import { Trash2, Plus, Save, X, RefreshCw, Pencil } from 'lucide-react';
import { useRental } from '../context/RentalContext';

const EMPTY = { studentId: '', name: '', phone: '', notes: '' };

export default function LateList() {
  const { lateList, loadFromApi } = useRental();
  const [editRow, setEditRow] = useState(null);   // 편집 중인 row 번호
  const [editData, setEditData] = useState({});
  const [addingRow, setAddingRow] = useState(false);
  const [newEntry, setNewEntry] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [confirmRow, setConfirmRow] = useState(null);

  async function saveEdit(row) {
    setSaving(true);
    try {
      await fetch(`/api/late-list/${row}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editData),
      });
      await loadFromApi();
      setEditRow(null);
    } catch (_) {}
    setSaving(false);
  }

  async function handleAdd(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await fetch('/api/late-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newEntry),
      });
      await loadFromApi();
      setNewEntry(EMPTY);
      setAddingRow(false);
    } catch (_) {}
    setSaving(false);
  }

  async function handleDelete(row) {
    await fetch(`/api/late-list/${row}`, { method: 'DELETE' });
    await loadFromApi();
    setConfirmRow(null);
  }

  function startEdit(entry) {
    setEditRow(entry.row);
    setEditData({ studentId: entry.studentId, name: entry.name, phone: entry.phone, notes: entry.notes });
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">지각 관리</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            엑셀 지각 시트의 내용을 직접 조회·수정합니다. 이 목록에 있는 학생이 대여 신청하면 승인 창에 비고가 표시됩니다.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={loadFromApi}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50">
            <RefreshCw size={14} /> 새로고침
          </button>
          <button onClick={() => { setAddingRow(true); setEditRow(null); }}
            className="flex items-center gap-1.5 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
            <Plus size={14} /> 추가
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">학번</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">이름</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">전화번호</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">비고</th>
              <th className="w-20 px-4 py-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {/* 추가 행 */}
            {addingRow && (
              <tr className="bg-blue-50">
                {['studentId','name','phone','notes'].map(f => (
                  <td key={f} className="px-3 py-2">
                    <input
                      value={newEntry[f]}
                      onChange={e => setNewEntry(n => ({ ...n, [f]: e.target.value }))}
                      placeholder={{ studentId:'학번', name:'이름', phone:'전화번호', notes:'비고' }[f]}
                      className="w-full px-2 py-1 text-sm border border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </td>
                ))}
                <td className="px-3 py-2">
                  <div className="flex gap-1">
                    <button onClick={handleAdd} disabled={saving || !newEntry.studentId}
                      className="p-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
                      <Save size={13} />
                    </button>
                    <button onClick={() => setAddingRow(false)}
                      className="p-1.5 bg-gray-200 text-gray-600 rounded-lg hover:bg-gray-300">
                      <X size={13} />
                    </button>
                  </div>
                </td>
              </tr>
            )}

            {/* 기존 행 */}
            {lateList.length === 0 && !addingRow ? (
              <tr>
                <td colSpan={5} className="text-center py-12 text-gray-400 text-sm">
                  지각 시트에 데이터가 없습니다
                </td>
              </tr>
            ) : (
              lateList.map(entry => (
                <tr key={entry.row} className="hover:bg-gray-50">
                  {editRow === entry.row ? (
                    // 편집 모드
                    <>
                      {['studentId','name','phone','notes'].map(f => (
                        <td key={f} className="px-3 py-1.5">
                          <input
                            value={editData[f] || ''}
                            onChange={e => setEditData(d => ({ ...d, [f]: e.target.value }))}
                            className="w-full px-2 py-1 text-sm border border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </td>
                      ))}
                      <td className="px-3 py-1.5">
                        <div className="flex gap-1">
                          <button onClick={() => saveEdit(entry.row)} disabled={saving}
                            className="p-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
                            <Save size={13} />
                          </button>
                          <button onClick={() => setEditRow(null)}
                            className="p-1.5 bg-gray-200 text-gray-600 rounded-lg hover:bg-gray-300">
                            <X size={13} />
                          </button>
                        </div>
                      </td>
                    </>
                  ) : (
                    // 보기 모드
                    <>
                      <td className="px-4 py-3 font-mono text-xs text-gray-600">{entry.studentId}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{entry.name}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{entry.phone}</td>
                      <td className="px-4 py-3 text-gray-500 text-sm max-w-xs truncate">{entry.notes}</td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          <button onClick={() => startEdit(entry)}
                            className="p-1.5 text-gray-400 hover:text-blue-500 hover:bg-blue-50 rounded-lg transition-colors">
                            <Pencil size={13} />
                          </button>
                          <button onClick={() => setConfirmRow(entry.row)}
                            className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors">
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* 삭제 확인 */}
      {confirmRow && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full">
            <h3 className="font-bold text-gray-900">이 항목을 삭제하시겠습니까?</h3>
            <p className="text-sm text-gray-500 mt-1">엑셀 지각 시트에서 해당 행이 삭제됩니다.</p>
            <div className="flex gap-2 mt-4">
              <button onClick={() => setConfirmRow(null)}
                className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-xl text-sm">취소</button>
              <button onClick={() => handleDelete(confirmRow)}
                className="flex-1 py-2.5 bg-red-500 text-white rounded-xl text-sm font-semibold hover:bg-red-600">삭제</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
