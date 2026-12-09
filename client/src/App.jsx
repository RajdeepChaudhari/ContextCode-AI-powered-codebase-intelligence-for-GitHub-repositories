import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { AppShell } from './components/layout/AppShell.jsx';
import { ProtectedRoute, PublicOnlyRoute } from './components/layout/RouteGuards.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import RepositoriesPage from './pages/RepositoriesPage.jsx';
import RepositoryPage from './pages/RepositoryPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import UsagePage from './pages/UsagePage.jsx';
import { Spinner } from './components/ui/index.js';

// The chat workspace carries the Markdown stack; load it only when opened.
const WorkspacePage = lazy(() => import('./pages/WorkspacePage.jsx'));
const CodeExplorerPage = lazy(() => import('./pages/CodeExplorerPage.jsx'));
const lazyPage = (Page) => (
  <Suspense
    fallback={
      <div className="grid h-dvh place-items-center">
        <Spinner />
      </div>
    }
  >
    <Page />
  </Suspense>
);
const workspace = lazyPage(WorkspacePage);

export default function App() {
  return (
    <Routes>
      <Route element={<PublicOnlyRoute />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/repositories" element={<RepositoriesPage />} />
          <Route path="/repositories/:id" element={<RepositoryPage />} />
          <Route path="/repositories/:id/chat" element={workspace} />
          <Route path="/repositories/:id/chat/:conversationId" element={workspace} />
          <Route path="/repositories/:id/code" element={lazyPage(CodeExplorerPage)} />
          <Route path="/usage" element={<UsagePage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Route>
      <Route path="/" element={<LandingPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
