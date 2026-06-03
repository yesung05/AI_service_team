import { useState, useEffect } from 'react';
import { RefreshCw, Trash2, Copy, CheckCircle, AlertCircle } from 'lucide-react';

const FIELD_GUIDE = [
  { slot: '학부',        key: '5b4f0ae6', col: 'college' },
  { slot: '학과',        key: '2ced0d39', col: 'department' },
  { slot: '학번',        key: '6081e5d8', col: 'studentId' },
  { slot: '이름',        key: '07a8f2c7', col: 'name' },
  { slot: '전화번호',    key: '5a65d399', col: 'phone' },
  { slot: '이메일',      key: '30eee1a8', col: 'email' },
  { slot: '사용 물품 1', key: '49b7e11e', col: 'itemName (행 1)' },
  { slot: '사용 물품 2', key: '4da36ab8', col: 'itemName (행 2)' },
  { slot: '사용 물품 3', key: '12690681', col: 'itemName (행 3)' },
  { slot: '사용 물품 4', key: '7dd62d63', col: 'itemName (행 4)' },
  { slot: '동의',        key: '686a05e8', col: 'consent (저장 안 함)' },
];

export default function WebhookDebug() {
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState('');
  const [serverHost, setServerHost] = useState(window.location.origin);

  async function fetchLog() {
    setLoading(true);
    try {
      const res = await fetch('/api/webhook/debug/log');
      if (res.ok) setLog(await res.json());
    } catch (_) {}
    setLoading(false);
  }

  async function clearLog() {
    await fetch('/api/webhook/debug/log', { method: 'DELETE' });
    setLog([]);
  }

  function copy(text, key) {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(''), 1500);
  }

  useEffect(() => { fetchLog(); }, []);

  const debugUrl = `${serverHost}/api/webhook/debug`;
  const zapierUrl = `${serverHost}/api/webhook/zapier`;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">웹훅 설정</h2>
        <p className="text-sm text-gray-500 mt-0.5">Zapier → 이 서버 연동 현황 및 수신 로그</p>
      </div>

      {/* URLs */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <div>
          <label className="text-xs font-semibold text-gray-600 block mb-1">서버 주소 (ngrok 주소로 변경)</label>
          <input
            value={serverHost}
            onChange={e => setServerHost(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          {[
            { label: '① 디버그 URL — 먼저 이걸로 테스트', url: debugUrl, key: 'debug', cls: 'bg-amber-50 border-amber-200' },
            { label: '② 실제 웹훅 URL — 확인 후 사용', url: zapierUrl, key: 'zapier', cls: 'bg-green-50 border-green-200' },
          ].map(({ label, url, key, cls }) => (
            <div key={key} className={`border rounded-xl px-4 py-3 ${cls}`}>
              <p className="text-xs font-semibold text-gray-600 mb-2">{label}</p>
              <div className="flex items-center gap-2">
                <code className="text-xs text-gray-800 flex-1 break-all">{url}</code>
                <button onClick={() => copy(url, key)} className="shrink-0 p-1.5 hover:bg-white/60 rounded-lg">
                  {copied === key
                    ? <CheckCircle size={14} className="text-green-500" />
                    : <Copy size={14} className="text-gray-400" />}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Field mapping reference */}
      <div className="bg-white border border-gray-200 rounded-xl p-5">
        <h3 className="text-sm font-semibold text-gray-900 mb-3">구글 폼 → 엑셀 필드 매핑</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50">
              <tr>
                <th className="text-left px-3 py-2 font-semibold text-gray-600">구글 폼 질문</th>
                <th className="text-left px-3 py-2 font-semibold text-gray-600">헥스 키</th>
                <th className="text-left px-3 py-2 font-semibold text-gray-600">엑셀 열</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {FIELD_GUIDE.map(f => (
                <tr key={f.key} className={f.slot.startsWith('사용 물품') ? 'bg-blue-50' : ''}>
                  <td className="px-3 py-2 font-medium text-gray-800">{f.slot}</td>
                  <td className="px-3 py-2 font-mono text-gray-500">{f.key}</td>
                  <td className="px-3 py-2 text-gray-600">{f.col}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-400 mt-3">
          물품을 1개만 선택하면 사용 물품 2~4 키가 body에 없음 → 엑셀 1행만 생성<br />
          물품 3개 선택 시 → 엑셀 3행 생성 (동일 신청자, 물품만 다르게)
        </p>
      </div>

      {/* Log */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900">
            수신 로그 <span className="text-xs font-normal text-gray-400">최근 20개</span>
          </h3>
          <div className="flex gap-2">
            <button onClick={fetchLog} disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 text-gray-700 rounded-lg text-xs font-medium hover:bg-gray-200">
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> 새로고침
            </button>
            {log.length > 0 && (
              <button onClick={clearLog}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 text-red-600 rounded-lg text-xs font-medium hover:bg-red-100">
                <Trash2 size={12} /> 초기화
              </button>
            )}
          </div>
        </div>

        {log.length === 0 ? (
          <div className="text-center py-10 text-gray-400">
            <AlertCircle size={28} className="mx-auto mb-2 opacity-40" />
            <p className="text-sm">수신된 웹훅이 없습니다</p>
            <p className="text-xs mt-1">디버그 URL로 Zapier 테스트를 보내면 여기에 표시됩니다</p>
          </div>
        ) : (
          <div className="space-y-3">
            {log.map((entry, i) => <LogEntry key={i} entry={entry} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function LogEntry({ entry }) {
  const [copied, setCopied] = useState(false);
  const parsed = entry.parsed || {};
  const annotated = entry.annotated || {};

  const personal = Object.entries(annotated).filter(([, v]) => v.role?.startsWith('개인정보:'));
  const items = Object.entries(annotated).filter(([, v]) => v.role?.startsWith('사용물품'));
  const meta = Object.entries(annotated).filter(([, v]) => v.role === 'metadata');

  function copy() {
    navigator.clipboard.writeText(JSON.stringify(entry.body, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden text-xs">
      <div className="flex items-center justify-between bg-gray-50 px-4 py-2">
        <span className="text-gray-500">{entry.received_at}</span>
        <button onClick={copy} className="flex items-center gap-1 text-gray-400 hover:text-gray-600">
          {copied ? <CheckCircle size={12} className="text-green-500" /> : <Copy size={12} />} 원본 복사
        </button>
      </div>

      <div className="p-4 space-y-3">
        {/* Personal */}
        {personal.length > 0 && (
          <div>
            <p className="font-semibold text-gray-500 mb-1.5">개인정보</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1">
              {personal.map(([k, v]) => (
                <div key={k} className="flex gap-1.5">
                  <span className="text-blue-600 font-medium shrink-0">
                    {v.role.replace('개인정보:', '')}
                  </span>
                  <span className="text-gray-700 truncate">{String(v.value)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Items */}
        {items.length > 0 && (
          <div>
            <p className="font-semibold text-gray-500 mb-1.5">선택 물품 ({items.length}개 → 엑셀 {items.length}행 생성)</p>
            <div className="flex flex-wrap gap-2">
              {items
                .sort((a, b) => a[1].role.localeCompare(b[1].role))
                .map(([k, v]) => (
                  <div key={k} className="flex items-center gap-1.5 bg-blue-50 border border-blue-100 rounded-lg px-2.5 py-1.5">
                    <span className="font-bold text-blue-600">{v.role}</span>
                    <span className="text-gray-800">{String(v.value)}</span>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Meta collapsed */}
        {meta.length > 0 && (
          <details>
            <summary className="text-gray-400 cursor-pointer select-none">
              메타데이터 ({meta.length}개)
            </summary>
            <div className="mt-1.5 space-y-0.5 pl-2">
              {meta.map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <span className="font-mono text-gray-400 shrink-0">{k}</span>
                  <span className="text-gray-500 truncate">{String(v.value)}</span>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
