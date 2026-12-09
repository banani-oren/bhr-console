import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '@/lib/auth'
import RequireRole from '@/components/RequireRole'
import Login from '@/pages/Login'
import SetPassword from '@/pages/SetPassword'
import Dashboard from '@/pages/Dashboard'
import Clients from '@/pages/Clients'
import Transactions from '@/pages/Transactions'
import HoursPage from '@/pages/hours/HoursPage'
import Team from '@/pages/Team'
import Users from '@/pages/Users'
import AuditLog from '@/pages/AuditLog'
import Services from '@/pages/Services'
import Suppliers from '@/pages/Suppliers'
import BillingReports from '@/pages/BillingReports'
import Cashflow from '@/pages/Cashflow'
import Reports from '@/pages/Reports'
import Bonuses from '@/pages/Bonuses'
import Attendance from '@/pages/Attendance'
import Profile from '@/pages/Profile'
import MobileShell from '@/pages/mobile/MobileShell'
import MobileLanding from '@/pages/mobile/MobileLanding'
import MobileHours from '@/pages/mobile/MobileHours'
import MobileAttendance from '@/pages/mobile/MobileAttendance'
import MobileProfile from '@/pages/mobile/MobileProfile'
import MobileDashboard from '@/pages/mobile/MobileDashboard'
import MobileAutoRoute from '@/components/MobileAutoRoute'
import FillPage from '@/pages/FillPage'
import { useAuth } from '@/lib/auth'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2,
      retry: 1,
    },
  },
})

// Repair 50: `/m` for an admin opens on the read-only dashboard; everyone else keeps the section picker unchanged.
function MobileIndex() {
  const { profile } = useAuth()
  return profile?.role === 'admin' ? <Navigate to="/m/dashboard" replace /> : <MobileLanding />
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <PublicOrConsole />
      </BrowserRouter>
    </QueryClientProvider>
  )
}

// Repair 55: /fill/:token (the employee's attendance fill link) is PUBLIC — rendered before and outside the auth
// bootstrap (no AuthProvider, no RequireRole → never redirected to /login) and outside MobileAutoRoute (a phone
// opening it from WhatsApp must NOT be sent to /m). Every other path renders the console exactly as before.
function PublicOrConsole() {
  const { pathname } = useLocation()
  if (pathname.startsWith('/fill/')) {
    return (
      <Routes>
        <Route path="/fill/:token" element={<FillPage />} />
      </Routes>
    )
  }
  return <Console />
}

function Console() {
  return (
        <AuthProvider>
          <MobileAutoRoute />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route
              path="/"
              element={
                <RequireRole allow={['admin', 'administration', 'recruiter']}>
                  <Dashboard />
                </RequireRole>
              }
            />
            <Route
              path="/clients"
              element={
                <RequireRole allow={['admin', 'administration']}>
                  <Clients />
                </RequireRole>
              }
            />
            <Route path="/agreements" element={<Navigate to="/clients" replace />} />
            <Route
              path="/transactions"
              element={
                <RequireRole allow={['admin', 'administration', 'recruiter']}>
                  <Transactions />
                </RequireRole>
              }
            />
            <Route
              path="/hours"
              element={
                <RequireRole allow={['admin', 'administration', 'recruiter']}>
                  <HoursPage />
                </RequireRole>
              }
            />
            <Route
              path="/team"
              element={
                <RequireRole allow={['admin']}>
                  <Team />
                </RequireRole>
              }
            />
            <Route
              path="/users"
              element={
                <RequireRole allow={['admin']}>
                  <Users />
                </RequireRole>
              }
            />
            <Route
              path="/audit-log"
              element={
                <RequireRole allow={['admin']}>
                  <AuditLog />
                </RequireRole>
              }
            />
            <Route
              path="/services"
              element={
                <RequireRole allow={['admin']}>
                  <Services />
                </RequireRole>
              }
            />
            <Route
              path="/suppliers"
              element={
                <RequireRole allow={['admin']}>
                  <Suppliers />
                </RequireRole>
              }
            />
            {/* Legacy /hours/report route — the report is now a dialog inside
                the rebuilt /hours admin tab; redirect old bookmarks. */}
            <Route path="/hours/report" element={<Navigate to="/hours" replace />} />
            <Route
              path="/billing-reports"
              element={
                <RequireRole allow={['admin', 'administration']}>
                  <BillingReports />
                </RequireRole>
              }
            />
            {/* Repair 62: תזרים — admin only, desktop only (RequireRole sends any phone to /m) */}
            <Route
              path="/cashflow"
              element={
                <RequireRole allow={['admin']}>
                  <Cashflow />
                </RequireRole>
              }
            />
            <Route
              path="/reports"
              element={
                <RequireRole allow={['admin']}>
                  <Reports />
                </RequireRole>
              }
            />
            <Route
              path="/bonuses"
              element={
                <RequireRole allow={['admin']}>
                  <Bonuses />
                </RequireRole>
              }
            />
            <Route
              path="/attendance"
              element={
                <RequireRole allow={['admin', 'administration', 'recruiter']}>
                  <Attendance />
                </RequireRole>
              }
            />
            <Route
              path="/profile"
              element={
                <RequireRole allow={['admin', 'administration', 'recruiter']}>
                  <Profile />
                </RequireRole>
              }
            />
            {/* Mobile is hours + attendance + profile for every role; admin additionally gets the read-only
                /m/dashboard (Repair 50). No other admin surface on mobile. `/m`
                itself renders the landing page with zero chrome (no
                MobileShell header/bottom-nav); the section routes below nest
                inside MobileShell for the shared header + bottom nav.
                withLayout={false} guarantees no admin sidebar leaks in. */}
            <Route
              path="/m"
              element={
                <RequireRole allow={['admin', 'administration', 'recruiter']} withLayout={false}>
                  <Outlet />
                </RequireRole>
              }
            >
              <Route index element={<MobileIndex />} />
              <Route element={<MobileShell />}>
                {/* Repair 50: admin-only, read-only. MobileDashboard redirects every other role to /m. */}
                <Route path="dashboard" element={<MobileDashboard />} />
                <Route path="hours" element={<MobileHours />} />
                <Route path="attendance" element={<MobileAttendance />} />
                <Route path="profile" element={<MobileProfile />} />
              </Route>
              {/* Legacy mobile transactions route → redirect to hours. */}
              <Route path="transactions" element={<Navigate to="/m/hours" replace />} />
            </Route>
            <Route path="/portal" element={<Navigate to="/login" replace />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </AuthProvider>
  )
}
