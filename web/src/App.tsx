import { Navigate, Route, Routes } from 'react-router-dom';
import Navbar from './components/Navbar';
import RequireRole from './components/RequireRole';
import EventPage from './pages/EventPage';
import EventsList from './pages/EventsList';
import Login from './pages/Login';
import MyBookings from './pages/MyBookings';
import Organizer from './pages/Organizer';
import Register from './pages/Register';

export default function App() {
  return (
    <>
      <Navbar />
      <main className="container">
        <Routes>
          <Route path="/" element={<EventsList />} />
          <Route path="/events/:id" element={<EventPage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route
            path="/my/bookings"
            element={
              <RequireRole role="CUSTOMER">
                <MyBookings />
              </RequireRole>
            }
          />
          <Route
            path="/organizer"
            element={
              <RequireRole role="ORGANIZER">
                <Organizer />
              </RequireRole>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}
