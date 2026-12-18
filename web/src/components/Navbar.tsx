import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="navbar">
      <Link to="/" className="brand">
        🎟 Tickets
      </Link>
      <nav>
        <NavLink to="/" end>
          Events
        </NavLink>
        {user?.role === 'CUSTOMER' && <NavLink to="/my/bookings">My Bookings</NavLink>}
        {user?.role === 'ORGANIZER' && <NavLink to="/organizer">Organizer</NavLink>}
      </nav>
      <div className="nav-user">
        {user ? (
          <>
            <span>
              {user.name} <span className="badge">{user.role}</span>
            </span>
            <button
              className="link"
              onClick={() => {
                logout();
                navigate('/');
              }}
            >
              Logout
            </button>
          </>
        ) : (
          <>
            <NavLink to="/login">Login</NavLink>
            <NavLink to="/register">Register</NavLink>
          </>
        )}
      </div>
    </header>
  );
}
