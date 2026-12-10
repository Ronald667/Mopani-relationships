import { useEffect, useState } from 'react'
import { Logo } from './Logo'
import {
  Users,
  UserPlus,
  ShieldAlert,
  Trash2,
  Sparkles,
  MessageCircle,
  User,
  LogIn,
  LogOut,
} from 'lucide-react'
import { AUTH_CHANGED_EVENT, getMyProfiles } from '@/utils/profileStorage'
import { getStoredAdminToken } from '@/utils/adminSession'
import { PWAInstallButton } from './PWAInstallButton'

interface NavbarProps {
  activeTab: string
  setActiveTab: (tab: string) => void
  onOpenLogin: () => void
  onLogout: () => void
}

function checkIsSignedIn(): boolean {
  return getMyProfiles().length > 0 || Boolean(getStoredAdminToken())
}

export function Navbar({ activeTab, setActiveTab, onOpenLogin, onLogout }: NavbarProps) {
  const [isSignedIn, setIsSignedIn] = useState<boolean>(() => checkIsSignedIn())

  useEffect(() => {
    const sync = () => setIsSignedIn(checkIsSignedIn())
    sync()
    window.addEventListener(AUTH_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  return (
    <header className="bg-white/95 backdrop-blur-md border-b border-rose-100 sticky top-0 z-40 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-18">
          <div
            onClick={() => setActiveTab('discover')}
            className="flex items-center gap-3 cursor-pointer group"
          >
            <Logo className="w-11 h-11 transition-transform group-hover:scale-105" />
            <div>
              <span className="text-xl font-black bg-gradient-to-r from-rose-700 via-rose-800 to-amber-700 bg-clip-text text-transparent">
                Mopani Singles-v2
              </span>
              <p className="text-[10px] uppercase tracking-wider text-rose-600 font-semibold">
                Limpopo Romance & Matchmaking
              </p>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-1">
            <button
              onClick={() => setActiveTab('discover')}
              className={`px-3 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1.5 ${
                activeTab === 'discover'
                  ? 'bg-rose-700 text-white shadow-md shadow-rose-700/20'
                  : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
              }`}
            >
              <Users className="w-4 h-4" /> Discover
            </button>

            <button
              onClick={() => setActiveTab('matches')}
              className={`px-3 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1.5 ${
                activeTab === 'matches'
                  ? 'bg-rose-700 text-white shadow-md shadow-rose-700/20'
                  : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
              }`}
            >
              <Sparkles className="w-4 h-4 text-amber-500" /> Matches
            </button>

            <button
              onClick={() => setActiveTab('chat')}
              className={`px-3 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1.5 ${
                activeTab === 'chat'
                  ? 'bg-rose-700 text-white shadow-md shadow-rose-700/20'
                  : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
              }`}
            >
              <MessageCircle className="w-4 h-4" /> Messages
            </button>

            <button
              onClick={() => setActiveTab('myprofile')}
              className={`px-3 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1.5 ${
                activeTab === 'myprofile'
                  ? 'bg-rose-700 text-white shadow-md shadow-rose-700/20'
                  : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
              }`}
            >
              <User className="w-4 h-4" /> My Profile
            </button>

            {!isSignedIn && (
              <button
                onClick={() => setActiveTab('register')}
                className={`px-3 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1.5 ${
                  activeTab === 'register'
                    ? 'bg-rose-700 text-white shadow-md shadow-rose-700/20'
                    : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
                }`}
              >
                <UserPlus className="w-4 h-4" /> Create Profile
              </button>
            )}

            <button
              onClick={() => setActiveTab('safety')}
              className={`px-3 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1.5 ${
                activeTab === 'safety'
                  ? 'bg-rose-700 text-white shadow-md shadow-rose-700/20'
                  : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
              }`}
            >
              <ShieldAlert className="w-4 h-4" /> Safety
            </button>

            <button
              onClick={() => setActiveTab('delete')}
              className={`px-2.5 py-2 rounded-xl text-sm font-semibold transition flex items-center gap-1 ${
                activeTab === 'delete'
                  ? 'bg-rose-700 text-white shadow-md'
                  : 'text-gray-600 hover:bg-rose-50 hover:text-rose-700'
              }`}
            >
              <Trash2 className="w-4 h-4" /> Delete
            </button>

            <PWAInstallButton />

            {isSignedIn ? (
              <button
                type="button"
                onClick={onLogout}
                className="ml-1 px-3 py-2 rounded-xl text-sm font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 transition flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" /> Log Out
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                className="ml-1 px-3.5 py-2 rounded-xl text-sm font-bold text-white bg-gray-900 hover:bg-black transition flex items-center gap-1.5 shadow-xs"
              >
                <LogIn className="w-4 h-4" /> Log In
              </button>
            )}
          </nav>

          {/* Mobile menu button */}
          <div className="flex md:hidden items-center gap-1.5">
            <PWAInstallButton compact />
            <button
              onClick={() => setActiveTab('myprofile')}
              className="bg-rose-700 text-white text-xs font-bold px-3 py-2 rounded-xl shadow-xs"
            >
              My Profile
            </button>
            {isSignedIn ? (
              <button
                type="button"
                onClick={onLogout}
                className="bg-red-50 border border-red-200 text-red-700 text-xs font-bold px-2.5 py-2 rounded-xl shadow-xs flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" /> Log Out
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                className="bg-gray-900 text-white text-xs font-bold px-2.5 py-2 rounded-xl shadow-xs flex items-center gap-1"
              >
                <LogIn className="w-3.5 h-3.5" /> Log In
              </button>
            )}
          </div>
        </div>

        {/* Mobile secondary bar */}
        <div className="flex md:hidden overflow-x-auto py-2.5 gap-2 border-t border-gray-100 scrollbar-none">
          <button
            onClick={() => setActiveTab('discover')}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'discover' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            Discover
          </button>
          <button
            onClick={() => setActiveTab('matches')}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'matches' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            Matches
          </button>
          <button
            onClick={() => setActiveTab('chat')}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'chat' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            Messages
          </button>
          <button
            onClick={() => setActiveTab('myprofile')}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'myprofile' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            My Profile
          </button>
          {!isSignedIn && (
            <button
              onClick={() => setActiveTab('register')}
              className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'register' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              Register
            </button>
          )}
          <button
            onClick={() => setActiveTab('safety')}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'safety' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            Safety
          </button>
          <button
            onClick={() => setActiveTab('delete')}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'delete' ? 'bg-rose-700 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            Delete
          </button>
        </div>
      </div>
    </header>
  )
}
