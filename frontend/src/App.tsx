import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router';
import { SeasonProvider, useAuth } from './hooks';
import { Admin } from './pages/Admin';
import { BracketPage } from './pages/BracketPage';
import { Dashboard } from './pages/Dashboard';
import { Landing } from './pages/Landing';
import { Leaderboard } from './pages/Leaderboard';
import { Verify } from './pages/Verify';

export function App() {
  return (
    <Routes>
      <Route path="/auth/verify" element={<Verify />} />
      <Route element={<SignedIn />}>
        <Route index element={<Dashboard />} />
        <Route path="brackets/new" element={<BracketPage />} />
        <Route path="brackets/:id" element={<BracketPage />} />
        <Route path="leaderboard" element={<Leaderboard />} />
        <Route path="admin" element={<AdminOnly />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** Shows the sign-in screen in place of any page until the user is signed in. */
function SignedIn() {
  const { user, logout } = useAuth();
  if (user === undefined) return <div className="loading">Loading…</div>;
  if (user === null) return <Landing />;

  return (
    <SeasonProvider>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            🏈 Playoff Bracket
          </NavLink>
          <nav>
            <NavLink to="/" end>
              My Brackets
            </NavLink>
            <NavLink to="/leaderboard">Leaderboard</NavLink>
            {user.isAdmin && <NavLink to="/admin">Admin</NavLink>}
          </nav>
          <div className="who">
            <span>{user.firstName}</span>
            <button className="link" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </SeasonProvider>
  );
}

function AdminOnly() {
  const { user } = useAuth();
  return user?.isAdmin ? <Admin /> : <Navigate to="/" replace />;
}
