import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { RentalProvider } from './context/RentalContext';
import Layout from './components/Layout';
import RentalNotification from './components/RentalNotification';
import Dashboard from './pages/Dashboard';
import Inventory from './pages/Inventory';
import RentalRequests from './pages/RentalRequests';
import History from './pages/History';
import Unreturned from './pages/Unreturned';
import WebhookDebug from './pages/WebhookDebug';
import LateList from './pages/LateList';
import Schedule from './pages/Schedule';
import Settings from './pages/Settings';
import RentalControl from './pages/RentalControl';
import ExcelEditor from './pages/ExcelEditor';
import Reservations from './pages/Reservations';

export default function App() {
  return (
    <BrowserRouter>
      <RentalProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/requests" element={<RentalRequests />} />
            <Route path="/history" element={<History />} />
            <Route path="/unreturned" element={<Unreturned />} />
            <Route path="/schedule" element={<Schedule />} />
            <Route path="/late" element={<LateList />} />
            <Route path="/rental-control" element={<RentalControl />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/excel-editor" element={<ExcelEditor />} />
            <Route path="/reservations" element={<Reservations />} />
            <Route path="/webhook" element={<WebhookDebug />} />
          </Routes>
        </Layout>
        {/* 웹훅 수신 시 화면 우상단에 실시간 팝업 */}
        <RentalNotification />
      </RentalProvider>
    </BrowserRouter>
  );
}
