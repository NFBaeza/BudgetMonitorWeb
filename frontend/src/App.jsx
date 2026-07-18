import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './auth/AuthProvider'
import { useI18n } from './i18n/LanguageProvider'
import Login from './auth/Login'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import MonthlyReport from './pages/MonthlyReport'
import Transactions from './pages/Transactions'
import CreditCards from './pages/CreditCards'
import Savings from './pages/Savings'
import Investment from './pages/Investment'
import Accounts from './pages/Accounts'
import Categories from './pages/Categories'
import Import from './pages/Import'

export default function App() {
  const { session, loading } = useAuth()
  const { t } = useI18n()

  if (loading) return <div className="center muted">{t('common.loading')}</div>
  if (!session) return <Login />

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/report" element={<MonthlyReport />} />
        <Route path="/transactions" element={<Transactions />} />
        <Route path="/cards" element={<CreditCards />} />
        <Route path="/savings" element={<Savings />} />
        <Route path="/investment" element={<Investment />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/categories" element={<Categories />} />
        <Route path="/import" element={<Import />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  )
}
