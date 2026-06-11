import { NavLink } from 'react-router-dom';
import { LayoutDashboard, Package, ClipboardList, History, AlertTriangle, Webhook, Clock, CalendarDays, Settings as SettingsIcon, Menu, PowerOff, TableProperties, CalendarClock } from 'lucide-react';
import { useState, useEffect } from 'react';
import { useRental } from '../context/RentalContext';

const navItems = [
  { to: '/', label: '대시보드', icon: LayoutDashboard, end: true },
  { to: '/inventory', label: '재고 관리', icon: Package },
  { to: '/requests', label: '대여 관리', icon: ClipboardList },
  { to: '/history', label: '대여 이력', icon: History },
  { to: '/unreturned', label: '미반납 관리', icon: AlertTriangle },
  { to: '/schedule', label: '당직 시간표', icon: CalendarDays },
  { to: '/late', label: '지각 관리', icon: Clock },
  { to: '/rental-control', label: '대여 제어', icon: PowerOff },
  { to: '/reservations', label: '방문 예약', icon: CalendarClock },
  { to: '/excel-editor',  label: 'Excel 편집', icon: TableProperties },
  { to: '/settings', label: '설정', icon: SettingsIcon },
  { to: '/webhook', label: '웹훅 설정', icon: Webhook },
];

export default function Layout({ children }) {
  const [open, setOpen] = useState(false);
  const [rentalOpen, setRentalOpen] = useState(true);
  const { stats } = useRental();

  useEffect(() => {
    fetch('http://localhost:8000/api/rental-status')
      .then(r => r.json())
      .then(d => setRentalOpen(d.open))
      .catch(() => {});

    const es = new EventSource('http://localhost:8000/api/events');
    es.addEventListener('rental_status', e => {
      const d = JSON.parse(e.data);
      setRentalOpen(d.open);
    });
    return () => es.close();
  }, []);

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      {/* Mobile overlay */}
      {open && (
        <div className="fixed inset-0 bg-black/40 z-20 lg:hidden" onClick={() => setOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed lg:static inset-y-0 left-0 z-30
        w-64 bg-white border-r border-gray-200 flex flex-col
        transform transition-transform duration-200
        ${open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
      `}>
        {/* Logo */}
        <div className="px-6 py-5 border-b border-gray-200">
          <h1 className="text-base font-bold text-gray-900 leading-tight">
            한울타리 총학생회
          </h1>
          <p className="text-xs text-blue-600 font-medium mt-0.5">빌려드립니다 관리 시스템</p>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              <Icon size={18} />
              {label}
              {label === '미반납 관리' && stats.unreturned > 0 && (
                <span className="ml-auto bg-red-100 text-red-700 text-xs font-semibold px-2 py-0.5 rounded-full">
                  {stats.unreturned}
                </span>
              )}
              {label === '대여 제어' && (
                <span className={`ml-auto text-xs font-bold px-2 py-0.5 rounded-full ${rentalOpen ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>
                  {rentalOpen ? 'ON' : 'OFF'}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200">
          <p className="text-xs text-gray-400">2026학년도 제58대</p>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar (mobile) */}
        <header className="lg:hidden flex items-center gap-3 px-4 py-3 bg-white border-b border-gray-200">
          <button onClick={() => setOpen(true)} className="p-1.5 rounded-lg hover:bg-gray-100">
            <Menu size={20} />
          </button>
          <span className="font-semibold text-gray-900 text-sm">빌려드립니다 관리</span>
        </header>

        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
