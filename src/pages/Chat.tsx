import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  hasDirectClientSupabase,
  hydrateSupabaseFromServerConfig,
  supabase,
} from '@/lib/supabase'
import {
  ChatFileAttachment,
  encodeFileMessageContent,
  formatFileSize,
  getMessagePreviewText,
  parseMessageContent,
  uploadFileToSupabase,
} from '@/lib/supabase/storage'
import { BackButton } from '@/components/BackButton'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { EmailVerificationModal } from '@/components/EmailVerificationModal'
import { SelfieVerificationModal } from '@/components/SelfieVerificationModal'
import {
  AUTH_CHANGED_EVENT,
  Profile,
  PrivateMessage,
  appendLocalThreadMessage,
  deleteMyProfile,
  fetchApprovedProfiles,
  fetchProfileById,
  generateProfileId,
  getActiveProfileId,
  getAllLocalConversationsForProfile,
  getLastSeenTimestamp,
  getLocalProfiles,
  getLocalThreadMessages,
  getMyProfiles,
  getPrivatePairKey,
  getProfileVerificationStatus,
  isProfileIdentityVerified,
  isProfileVerifiedForConnect,
  isValidUuid,
  markThreadAsSeen,
  normalizePhone,
  saveProfileToSupabase,
  setActiveProfileId,
  syncMyProfilesStatus,
  updateMyProfile,
  updateProfileModerationStatus,
} from '@/utils/profileStorage'
import {
  clearStoredAdminToken,
  exchangeSupabaseSessionForAdminToken,
  fetchAdminStatus,
  getStoredAdminToken,
  setStoredAdminToken,
} from '@/utils/adminSession'
import {
  MessageCircle,
  Send,
  CheckCheck,
  Lock,
  MailCheck,
  UserPlus,
  Users,
  Paperclip,
  FileText,
  Download,
  X,
  FolderOpen,
  Search,
  AlertCircle,
  BadgeCheck,
  AlertTriangle,
  ShieldCheck,
  Ban,
  Camera,
  Clock,
  RefreshCw,
  Eye,
  EyeOff,
  ArrowLeft,
} from 'lucide-react'

interface Conversation {
  profileId: string
  profileName: string
  profilePhoto: string
  village: string
  municipality: string
  whatsapp: string
  isVerified: boolean
  lastMessage: string
  lastTime: string
  lastTimestamp: number
  unreadCount: number
}

interface InboxReportRecord {
  id?: string
  reported_id: string
  reason: string
  created_at?: string
  reported_name?: string
  reported_village?: string
  reported_municipality?: string
  reported_photo_url?: string
  reported_is_banned?: boolean
}

const ADMIN_REPORTS_INBOX_ID = '__admin_reports_inbox__'
const MAX_CHAT_FILE_BYTES = 15 * 1024 * 1024

function formatMessageTime(iso: string): string {
  const ts = new Date(iso)
  if (Number.isNaN(ts.getTime())) return ''
  return ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function Chat({
  initialChatId,
  onGoRegister,
  onGoMyProfile,
  onBack,
}: {
  initialChatId?: string
  onGoRegister: () => void
  onGoMyProfile: () => void
  onBack: () => void
}) {
  const [myProfiles, setMyProfiles] = useState<Profile[]>(() => getMyProfiles())
  const [senderProfileId, setSenderProfileId] = useState<string>(() => getActiveProfileId())
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeChatId, setActiveChatId] = useState<string>('')
  const [messages, setMessages] = useState<PrivateMessage[]>([])
  const [inputText, setInputText] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [sending, setSending] = useState(false)
  const [chatError, setChatError] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [showSharedFiles, setShowSharedFiles] = useState(false)
  const [loadingThreads, setLoadingThreads] = useState(true)
  const [verifyModalOpen, setVerifyModalOpen] = useState(false)
  const [selfieModalOpen, setSelfieModalOpen] = useState(false)
  const [adminEmail, setAdminEmail] = useState('phasharonny@gmail.com')
  const [adminToken, setAdminTokenState] = useState(() => getStoredAdminToken())
  const [inboxReports, setInboxReports] = useState<InboxReportRecord[]>([])
  const [loadingReports, setLoadingReports] = useState(false)
  const [reportsError, setReportsError] = useState('')
  const [adminPasscodeInput, setAdminPasscodeInput] = useState('')
  const [showAdminPasscode, setShowAdminPasscode] = useState(false)
  const [unlockingAdmin, setUnlockingAdmin] = useState(false)
  const [banningReportId, setBanningReportId] = useState('')
  const [mobileView, setMobileView] = useState<'list' | 'thread'>(() =>
    initialChatId ? 'thread' : 'list'
  )
  const [refreshingThread, setRefreshingThread] = useState(false)

  const setAdminToken = useCallback((token: string) => {
    setAdminTokenState(token)
    if (token) {
      setStoredAdminToken(token)
    } else {
      clearStoredAdminToken()
    }
  }, [])

  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const broadcastRef = useRef<BroadcastChannel | null>(null)
  const activeChatIdRef = useRef<string>('')
  const conversationsRef = useRef<Conversation[]>([])
  const lastScrollMetaRef = useRef<{ chatId: string; count: number }>({ chatId: '', count: 0 })

  useEffect(() => {
    activeChatIdRef.current = activeChatId
  }, [activeChatId])

  useEffect(() => {
    conversationsRef.current = conversations
  }, [conversations])

  useEffect(() => {
    if (initialChatId) {
      setMobileView('thread')
    }
  }, [initialChatId])

  const activeSenderProfile = myProfiles.find((p) => p.id === senderProfileId) || myProfiles[0] || null
  const isAdminInboxEligible = Boolean(
    adminToken ||
      (activeSenderProfile?.email &&
        adminEmail &&
        activeSenderProfile.email.trim().toLowerCase() === adminEmail.trim().toLowerCase())
  )

  const buildConversations = useCallback(async (currentSenderId: string, preferredChatId?: string) => {
    if (!currentSenderId) {
      setConversations([])
      setActiveChatId('')
      setLoadingThreads(false)
      return
    }

    setLoadingThreads(true)
    try {
      const senderLower = currentSenderId.toLowerCase()
      const approvedProfiles = await fetchApprovedProfiles()
      const localAll = getLocalProfiles()
      const ownOthers = getMyProfiles().filter(
        (p) => isValidUuid(p.id) && p.id.toLowerCase() !== senderLower
      )

      const profileDirectory = new Map<string, Profile>()
      for (const p of [...approvedProfiles, ...ownOthers]) {
        if (isValidUuid(p.id) && p.id.toLowerCase() !== senderLower && !p.is_banned) {
          profileDirectory.set(p.id, p)
        }
      }

      const localThreadMap = getAllLocalConversationsForProfile(currentSenderId)
      const remoteThreadMap: Record<string, PrivateMessage[]> = {}

      await hydrateSupabaseFromServerConfig()
      let fetchedMessages: PrivateMessage[] | null = null

      if (hasDirectClientSupabase()) {
        try {
          const { data, error } = await supabase
            .from('messages')
            .select('*')
            .or(`sender_id.eq.${currentSenderId},receiver_id.eq.${currentSenderId}`)
            .order('created_at', { ascending: true })

          if (!error && data) {
            fetchedMessages = data as PrivateMessage[]
          }
        } catch {
          // fall through to server proxy
        }
      }

      if (!fetchedMessages) {
        try {
          const res = await fetch(`/api/messages?profileId=${encodeURIComponent(currentSenderId)}`)
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean
            messages?: PrivateMessage[]
          }
          if (res.ok && json.ok && Array.isArray(json.messages)) {
            fetchedMessages = json.messages
          }
        } catch {
          // fall back to local threads
        }
      }

      if (fetchedMessages) {
        for (const msg of fetchedMessages) {
          const peerId = msg.sender_id === currentSenderId ? msg.receiver_id : msg.sender_id
          if (!peerId || !isValidUuid(peerId) || peerId.toLowerCase() === senderLower) continue
          if (!remoteThreadMap[peerId]) remoteThreadMap[peerId] = []
          remoteThreadMap[peerId].push(msg)
          appendLocalThreadMessage(msg)
        }
      }

      const peerIdsWithMessages = new Set([
        ...Object.keys(localThreadMap).filter(
          (pid) => isValidUuid(pid) && pid.toLowerCase() !== senderLower
        ),
        ...Object.keys(remoteThreadMap).filter(
          (pid) => isValidUuid(pid) && pid.toLowerCase() !== senderLower
        ),
      ])
      if (
        preferredChatId &&
        preferredChatId !== ADMIN_REPORTS_INBOX_ID &&
        isValidUuid(preferredChatId) &&
        preferredChatId.toLowerCase() !== senderLower
      ) {
        peerIdsWithMessages.add(preferredChatId)
      }

      for (const peerId of peerIdsWithMessages) {
        if (!profileDirectory.has(peerId)) {
          const remoteOrLocal = localAll.find((lp) => lp.id === peerId) || (await fetchProfileById(peerId))
          if (remoteOrLocal && isValidUuid(remoteOrLocal.id) && !remoteOrLocal.is_banned) {
            profileDirectory.set(peerId, remoteOrLocal)
          }
        }
      }

      const convList: Conversation[] = Array.from(profileDirectory.values()).map((peer) => {
        const mergedMap = new Map<string, PrivateMessage>()
        for (const m of localThreadMap[peer.id] || []) mergedMap.set(m.id, m)
        for (const m of remoteThreadMap[peer.id] || []) mergedMap.set(m.id, m)

        const sorted = Array.from(mergedMap.values()).sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        )
        const latest = sorted[sorted.length - 1]
        const lastSeen = getLastSeenTimestamp(currentSenderId, peer.id)
        const unreadCount = sorted.filter(
          (m) =>
            m.sender_id === peer.id &&
            m.receiver_id === currentSenderId &&
            new Date(m.created_at).getTime() > lastSeen
        ).length

        return {
          profileId: peer.id,
          profileName: peer.full_name,
          profilePhoto: peer.photo_url || '',
          village: peer.village || 'Mopani',
          municipality: peer.municipality || 'Limpopo',
          whatsapp: peer.whatsapp || '',
          isVerified: isProfileIdentityVerified(peer),
          lastMessage: latest ? getMessagePreviewText(latest.content) : 'Private chat — no messages yet',
          lastTime: latest ? formatMessageTime(latest.created_at) : '',
          lastTimestamp: latest ? new Date(latest.created_at).getTime() : 0,
          unreadCount,
        }
      })

      convList.sort((a, b) => {
        if (b.lastTimestamp !== a.lastTimestamp) return b.lastTimestamp - a.lastTimestamp
        return a.profileName.localeCompare(b.profileName)
      })

      setConversations(convList)

      if (preferredChatId && convList.some((c) => c.profileId === preferredChatId)) {
        setActiveChatId(preferredChatId)
        markThreadAsSeen(currentSenderId, preferredChatId)
        setMobileView('thread')
      } else if (convList.length > 0) {
        setActiveChatId((prev) => {
          if (prev && convList.some((c) => c.profileId === prev)) return prev
          return convList[0].profileId
        })
      } else {
        setActiveChatId('')
      }
    } finally {
      setLoadingThreads(false)
    }
  }, [])

  useEffect(() => {
    const refreshAuthAndProfile = () => {
      const mine = getMyProfiles()
      setMyProfiles(mine)
      const activeId = getActiveProfileId()
      setSenderProfileId(activeId)
      setAdminTokenState(getStoredAdminToken())
      return activeId
    }

    const activeId = refreshAuthAndProfile()
    void buildConversations(activeId, initialChatId)

    void syncMyProfilesStatus().then((synced) => {
      setMyProfiles(synced)
      const nextActiveId = getActiveProfileId()
      setSenderProfileId(nextActiveId)
    })

    void fetchAdminStatus().then(async (status) => {
      setAdminEmail(status.adminEmail)
      if (!getStoredAdminToken()) {
        const exchanged = await exchangeSupabaseSessionForAdminToken(status.adminEmail)
        if (exchanged.ok && exchanged.token) {
          setAdminToken(exchanged.token)
        }
      }
    })

    const onAuthChanged = () => {
      const nextId = refreshAuthAndProfile()
      void buildConversations(nextId, activeChatIdRef.current || initialChatId)
    }
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged)
    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged)
    }
  }, [initialChatId, buildConversations, setAdminToken])

  const loadInboxReports = useCallback(
    async (token: string) => {
      if (!token) return
      setLoadingReports(true)
      setReportsError('')
      try {
        const res = await fetch('/api/admin/reports', {
          headers: { 'X-Admin-Token': token },
        })
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          reports?: InboxReportRecord[]
          error?: string
        }
        if (res.status === 401) {
          setAdminToken('')
          setReportsError('Admin session expired. Please unlock to view reports.')
          return
        }
        if (!res.ok || !json.ok) {
          setReportsError(json.error || 'Could not load safety reports.')
          return
        }
        let localReports: InboxReportRecord[] = []
        try {
          localReports = JSON.parse(localStorage.getItem('mopani_reports') || '[]') as InboxReportRecord[]
        } catch {
          localReports = []
        }
        setInboxReports([...(json.reports || []), ...localReports])
      } catch {
        setReportsError('Network error loading safety reports.')
      } finally {
        setLoadingReports(false)
      }
    },
    [setAdminToken]
  )

  useEffect(() => {
    if (adminToken) {
      void loadInboxReports(adminToken)
    }
  }, [adminToken, loadInboxReports])

  useEffect(() => {
    if (!initialChatId && !activeChatId && isAdminInboxEligible && !loadingThreads) {
      setActiveChatId(ADMIN_REPORTS_INBOX_ID)
    }
  }, [initialChatId, activeChatId, isAdminInboxEligible, loadingThreads])

  const handleUnlockReportsInbox = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!adminPasscodeInput.trim() || unlockingAdmin) return
    setUnlockingAdmin(true)
    setReportsError('')
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: adminEmail, passcode: adminPasscodeInput }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        token?: string
        error?: string
      }
      if (!res.ok || !json.ok || !json.token) {
        setReportsError(json.error || 'Invalid admin password.')
        return
      }
      setAdminPasscodeInput('')
      setAdminToken(json.token)
    } finally {
      setUnlockingAdmin(false)
    }
  }

  const handleBanReportedUserFromInbox = async (reportedId: string) => {
    if (!adminToken || banningReportId) return
    setBanningReportId(reportedId)
    try {
      const res = await fetch('/api/admin/moderate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken,
        },
        body: JSON.stringify({ profileId: reportedId, action: 'ban' }),
      })
      if (res.ok) {
        updateProfileModerationStatus(reportedId, { is_banned: true })
        setInboxReports((prev) =>
          prev.map((r) =>
            r.reported_id === reportedId ? { ...r, reported_is_banned: true } : r
          )
        )
      }
    } finally {
      setBanningReportId('')
    }
  }

  const loadActiveThread = useCallback(async (currentSenderId: string, peerId: string) => {
    if (!currentSenderId || !peerId) {
      setMessages([])
      return
    }

    const localMsgs = getLocalThreadMessages(currentSenderId, peerId)
    const merged = new Map<string, PrivateMessage>()
    for (const m of localMsgs) merged.set(m.id, m)

    await hydrateSupabaseFromServerConfig()
    let threadMessages: PrivateMessage[] | null = null

    if (hasDirectClientSupabase()) {
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .or(
            `and(sender_id.eq.${currentSenderId},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${currentSenderId})`
          )
          .order('created_at', { ascending: true })

        if (!error && data) {
          threadMessages = data as PrivateMessage[]
        }
      } catch {
        // fall through to server proxy
      }
    }

    if (!threadMessages) {
      try {
        const res = await fetch(
          `/api/messages?senderId=${encodeURIComponent(currentSenderId)}&peerId=${encodeURIComponent(peerId)}`
        )
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          messages?: PrivateMessage[]
        }
        if (res.ok && json.ok && Array.isArray(json.messages)) {
          threadMessages = json.messages
        }
      } catch {
        // keep local messages
      }
    }

    if (threadMessages) {
      for (const m of threadMessages) {
        merged.set(m.id, m)
        appendLocalThreadMessage(m)
      }
    }

    const sorted = Array.from(merged.values()).sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    )
    setMessages(sorted)
    markThreadAsSeen(currentSenderId, peerId)
  }, [])

  useEffect(() => {
    if (!senderProfileId || !activeChatId || activeChatId === ADMIN_REPORTS_INBOX_ID) {
      setMessages([])
      return
    }
    loadActiveThread(senderProfileId, activeChatId)
  }, [senderProfileId, activeChatId, loadActiveThread])

  const syncInboxMessages = useCallback(async (currentSenderId: string) => {
    if (!currentSenderId) return
    await hydrateSupabaseFromServerConfig()
    let fetchedMessages: PrivateMessage[] | null = null

    if (hasDirectClientSupabase()) {
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .or(`sender_id.eq.${currentSenderId},receiver_id.eq.${currentSenderId}`)
          .order('created_at', { ascending: true })

        if (!error && data) {
          fetchedMessages = data as PrivateMessage[]
        }
      } catch {
        // fall through to server proxy
      }
    }

    if (!fetchedMessages) {
      try {
        const res = await fetch(`/api/messages?profileId=${encodeURIComponent(currentSenderId)}`)
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          messages?: PrivateMessage[]
        }
        if (res.ok && json.ok && Array.isArray(json.messages)) {
          fetchedMessages = json.messages
        }
      } catch {
        return
      }
    }

    if (!fetchedMessages) return

    const byPeer: Record<string, PrivateMessage[]> = {}
    for (const msg of fetchedMessages) {
      appendLocalThreadMessage(msg)
      const peerId = msg.sender_id === currentSenderId ? msg.receiver_id : msg.sender_id
      if (!peerId || peerId === currentSenderId) continue
      if (!byPeer[peerId]) byPeer[peerId] = []
      byPeer[peerId].push(msg)
    }

    const currentActivePeer = activeChatIdRef.current
    if (currentActivePeer && currentActivePeer !== ADMIN_REPORTS_INBOX_ID) {
      const localMsgs = getLocalThreadMessages(currentSenderId, currentActivePeer)
      const merged = new Map<string, PrivateMessage>()
      for (const m of localMsgs) merged.set(m.id, m)
      for (const m of byPeer[currentActivePeer] || []) merged.set(m.id, m)
      const sortedActive = Array.from(merged.values()).sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      )
      setMessages((prev) => {
        if (
          prev.length === sortedActive.length &&
          prev.every((m, idx) => m.id === sortedActive[idx]?.id)
        ) {
          return prev
        }
        return sortedActive
      })
      markThreadAsSeen(currentSenderId, currentActivePeer)
    }

    const existingIds = new Set(conversationsRef.current.map((c) => c.profileId))
    setConversations((prev) => {
      const updated = prev.map((c) => {
        const peerMsgs = byPeer[c.profileId]
        if (!peerMsgs || peerMsgs.length === 0) return c
        const latest = peerMsgs[peerMsgs.length - 1]
        const lastSeen = getLastSeenTimestamp(currentSenderId, c.profileId)
        const unreadCount =
          c.profileId === currentActivePeer
            ? 0
            : peerMsgs.filter(
                (m) =>
                  m.sender_id === c.profileId &&
                  m.receiver_id === currentSenderId &&
                  new Date(m.created_at).getTime() > lastSeen
              ).length
        return {
          ...c,
          lastMessage: getMessagePreviewText(latest.content),
          lastTime: formatMessageTime(latest.created_at),
          lastTimestamp: new Date(latest.created_at).getTime(),
          unreadCount,
        }
      })
      updated.sort((a, b) => {
        if (b.lastTimestamp !== a.lastTimestamp) return b.lastTimestamp - a.lastTimestamp
        return a.profileName.localeCompare(b.profileName)
      })
      return updated
    })

    const missingPeerIds = Object.keys(byPeer).filter((pid) => !existingIds.has(pid))
    if (missingPeerIds.length > 0) {
      for (const pid of missingPeerIds) {
        const peerProfile = await fetchProfileById(pid)
        if (!peerProfile || peerProfile.is_banned) continue
        const peerMsgs = byPeer[pid] || []
        const latest = peerMsgs[peerMsgs.length - 1]
        if (!latest) continue
        const lastSeen = getLastSeenTimestamp(currentSenderId, pid)
        const unreadCount =
          pid === currentActivePeer
            ? 0
            : peerMsgs.filter(
                (m) =>
                  m.sender_id === pid &&
                  m.receiver_id === currentSenderId &&
                  new Date(m.created_at).getTime() > lastSeen
              ).length
        setConversations((prev) => {
          if (prev.some((c) => c.profileId === pid)) return prev
          const added: Conversation = {
            profileId: peerProfile.id,
            profileName: peerProfile.full_name,
            profilePhoto: peerProfile.photo_url || '',
            village: peerProfile.village || 'Mopani',
            municipality: peerProfile.municipality || 'Limpopo',
            whatsapp: peerProfile.whatsapp || '',
            isVerified: isProfileIdentityVerified(peerProfile),
            lastMessage: getMessagePreviewText(latest.content),
            lastTime: formatMessageTime(latest.created_at),
            lastTimestamp: new Date(latest.created_at).getTime(),
            unreadCount,
          }
          return [added, ...prev].sort((a, b) => b.lastTimestamp - a.lastTimestamp)
        })
      }
    }
  }, [])

  // Auto-poll verification status while waiting for admin selfie approval
  const senderIsVerified = activeSenderProfile ? isProfileVerifiedForConnect(activeSenderProfile) : false
  useEffect(() => {
    if (!activeSenderProfile || senderIsVerified || adminToken) return
    const timer = window.setInterval(() => {
      void syncMyProfilesStatus().then((synced) => {
        setMyProfiles(synced)
        setSenderProfileId(getActiveProfileId())
      })
    }, 10000)
    return () => window.clearInterval(timer)
  }, [activeSenderProfile, senderIsVerified, adminToken])

  // Global realtime listener + background polling for ALL incoming/outgoing messages for senderProfileId
  useEffect(() => {
    if (!senderProfileId) return

    let cancelled = false
    let msgChannel: ReturnType<typeof supabase.channel> | null = null
    let profileChannel: ReturnType<typeof supabase.channel> | null = null
    let pollTimer: number | null = null

    const handleIncomingMessage = async (newMsg: PrivateMessage) => {
      const involvesSender =
        newMsg.sender_id === senderProfileId || newMsg.receiver_id === senderProfileId
      if (!involvesSender) return

      const peerId = newMsg.sender_id === senderProfileId ? newMsg.receiver_id : newMsg.sender_id
      if (!peerId || peerId === senderProfileId) return

      appendLocalThreadMessage(newMsg)

      const currentActivePeer = activeChatIdRef.current
      if (peerId === currentActivePeer) {
        setMessages((prev) => (prev.some((m) => m.id === newMsg.id) ? prev : [...prev, newMsg]))
        markThreadAsSeen(senderProfileId, peerId)
      }

      const preview = getMessagePreviewText(newMsg.content)
      const timeLabel = formatMessageTime(newMsg.created_at)
      const msgTs = new Date(newMsg.created_at).getTime()

      setConversations((prev) => {
        const exists = prev.some((c) => c.profileId === peerId)
        if (exists) {
          const updated = prev.map((c) =>
            c.profileId === peerId
              ? {
                  ...c,
                  lastMessage: preview,
                  lastTime: timeLabel,
                  lastTimestamp: msgTs,
                  unreadCount:
                    peerId === currentActivePeer
                      ? 0
                      : newMsg.sender_id === peerId
                      ? c.unreadCount + 1
                      : c.unreadCount,
                }
              : c
          )
          updated.sort((a, b) => b.lastTimestamp - a.lastTimestamp)
          return updated
        }
        return prev
      })

      const peerProfile = await fetchProfileById(peerId)
      if (peerProfile && !peerProfile.is_banned) {
        setConversations((prev) => {
          if (prev.some((c) => c.profileId === peerId)) return prev
          const newConv: Conversation = {
            profileId: peerProfile.id,
            profileName: peerProfile.full_name,
            profilePhoto: peerProfile.photo_url || '',
            village: peerProfile.village || 'Mopani',
            municipality: peerProfile.municipality || 'Limpopo',
            whatsapp: peerProfile.whatsapp || '',
            isVerified: isProfileIdentityVerified(peerProfile),
            lastMessage: preview,
            lastTime: timeLabel,
            lastTimestamp: msgTs,
            unreadCount: peerId === currentActivePeer ? 0 : 1,
          }
          return [newConv, ...prev]
        })
      }
    }

    if (typeof BroadcastChannel !== 'undefined') {
      broadcastRef.current = new BroadcastChannel('mopani_private_chat')
      broadcastRef.current.onmessage = (event) => {
        const incoming = event.data as PrivateMessage
        if (incoming) void handleIncomingMessage(incoming)
      }
    }

    const handleStorage = () => {
      if (activeChatIdRef.current && activeChatIdRef.current !== ADMIN_REPORTS_INBOX_ID) {
        void loadActiveThread(senderProfileId, activeChatIdRef.current)
      }
    }
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== 'hidden') {
        void syncInboxMessages(senderProfileId)
      }
    }
    window.addEventListener('storage', handleStorage)
    window.addEventListener('focus', handleVisibilityOrFocus)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)

    void (async () => {
      await hydrateSupabaseFromServerConfig()
      if (cancelled) return

      const directReady = hasDirectClientSupabase()
      if (directReady) {
        msgChannel = supabase
          .channel(`user-inbox-${senderProfileId}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'messages' },
            (payload) => {
              void handleIncomingMessage(payload.new as PrivateMessage)
            }
          )
          .subscribe()

        profileChannel = supabase
          .channel(`user-directory-${senderProfileId}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'profiles' },
            () => {
              void buildConversations(senderProfileId, activeChatIdRef.current)
            }
          )
          .subscribe()
      }

      const pollIntervalMs = directReady ? 15000 : 4000
      pollTimer = window.setInterval(() => {
        if (document.visibilityState !== 'hidden') {
          void syncInboxMessages(senderProfileId)
        }
      }, pollIntervalMs)
    })()

    return () => {
      cancelled = true
      if (msgChannel) supabase.removeChannel(msgChannel)
      if (profileChannel) supabase.removeChannel(profileChannel)
      if (pollTimer !== null) {
        window.clearInterval(pollTimer)
      }
      broadcastRef.current?.close()
      broadcastRef.current = null
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener('focus', handleVisibilityOrFocus)
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
    }
  }, [senderProfileId, buildConversations, loadActiveThread, syncInboxMessages])

  useEffect(() => {
    const prev = lastScrollMetaRef.current
    const chatChanged = prev.chatId !== activeChatId
    const addedMessages = messages.length > prev.count
    if (chatChanged || addedMessages) {
      messagesEndRef.current?.scrollIntoView({ behavior: chatChanged ? 'auto' : 'smooth' })
    }
    lastScrollMetaRef.current = { chatId: activeChatId, count: messages.length }
  }, [messages, activeChatId])

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    setChatError('')
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    if (file.size > MAX_CHAT_FILE_BYTES) {
      setChatError('File size must be 15 MB or smaller.')
      return
    }
    setSelectedFile(file)
  }

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if ((!inputText.trim() && !selectedFile) || !activeChatId || !senderProfileId || sending) return

    let effectiveSenderId = senderProfileId.trim()
    let effectiveSenderProfile = activeSenderProfile

    if (!isValidUuid(effectiveSenderId)) {
      const normalizedMine = getMyProfiles()
      const refreshedId = getActiveProfileId()
      setMyProfiles(normalizedMine)
      if (refreshedId) {
        setSenderProfileId(refreshedId)
        effectiveSenderId = refreshedId
        effectiveSenderProfile =
          normalizedMine.find((p) => p.id === refreshedId) || normalizedMine[0] || null
      }
    }

    if (!isValidUuid(effectiveSenderId)) {
      setChatError('Your active profile ID could not be validated. Please open My Profile and re-save your profile.')
      return
    }

    const receiverId = activeChatId.trim()
    if (!isValidUuid(receiverId) || effectiveSenderId.toLowerCase() === receiverId.toLowerCase()) {
      setChatError('Please choose another member from the chat list to send a private message.')
      return
    }

    if (!adminToken && effectiveSenderProfile && !isProfileVerifiedForConnect(effectiveSenderProfile)) {
      setChatError('Please verify your profile with Email or Selfie before sending messages.')
      return
    }

    setChatError('')
    setSending(true)

    try {
      const text = inputText.trim()
      let messageContent = text

      if (selectedFile) {
        const pairKey = getPrivatePairKey(effectiveSenderId, receiverId)
        const uploadRes = await uploadFileToSupabase(
          selectedFile,
          'chat',
          selectedFile.name,
          pairKey,
          {
            senderId: effectiveSenderId,
            receiverId,
            adminToken: adminToken || undefined,
          }
        )

        if (!uploadRes.url) {
          setChatError(
            uploadRes.error
              ? `Could not upload file (${uploadRes.error}).`
              : 'Could not upload file. Please try a smaller file or check your connection.'
          )
          setSending(false)
          return
        }

        const attachment: ChatFileAttachment = {
          url: uploadRes.url,
          name: uploadRes.fileName,
          mime: uploadRes.fileType,
          size: uploadRes.fileSize,
          caption: text || undefined,
          storedInSupabase: uploadRes.storedInSupabase,
        }
        messageContent = encodeFileMessageContent(attachment)
      }

      const optimisticId = generateProfileId()
      const nowIso = new Date().toISOString()
      let persisted: PrivateMessage | null = null
      let serverUnavailable = false

      try {
        const needsAdminTokenInBody = Boolean(
          adminToken && (!effectiveSenderProfile || !isProfileVerifiedForConnect(effectiveSenderProfile))
        )
        const postSend = async (fromId: string, includeAdminToken = needsAdminTokenInBody) => {
          const res = await fetch('/api/messages/send', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: optimisticId,
              sender_id: fromId,
              receiver_id: receiverId,
              content: messageContent,
              ...(includeAdminToken && adminToken ? { admin_token: adminToken } : {}),
            }),
          })
          const rawText = await res.text().catch(() => '')
          let json: {
            ok?: boolean
            code?: string
            message?: PrivateMessage
            error?: string
          } = {}
          try {
            if (rawText) json = JSON.parse(rawText) as typeof json
          } catch {
            json = {}
          }
          return { res, rawText, json }
        }

        let attempt = await postSend(effectiveSenderId)
        if (attempt.res.status === 403 && !attempt.json.error) {
          await fetch('/api/health', { credentials: 'same-origin' }).catch(() => {})
          attempt = await postSend(effectiveSenderId, false)
        }
        if (
          (attempt.json.code === 'SENDER_NOT_FOUND' ||
            /sender profile not found/i.test(attempt.json.error || '')) &&
          effectiveSenderProfile
        ) {
          const synced = await saveProfileToSupabase({
            ...effectiveSenderProfile,
            id: effectiveSenderId,
          })
          if (synced.syncedToSupabase) {
            const updatedMine = updateMyProfile(synced.profile)
            setMyProfiles(updatedMine)
            setActiveProfileId(synced.profile.id)
            setSenderProfileId(synced.profile.id)
            effectiveSenderId = synced.profile.id
            attempt = await postSend(effectiveSenderId)
          } else if (
            synced.existingProfileId &&
            isValidUuid(synced.existingProfileId) &&
            synced.existingProfileId.toLowerCase() !== receiverId.toLowerCase()
          ) {
            const existingRemote = await fetchProfileById(synced.existingProfileId)
            const adoptedProfile: Profile = existingRemote
              ? { ...effectiveSenderProfile, ...existingRemote, id: synced.existingProfileId }
              : { ...effectiveSenderProfile, id: synced.existingProfileId }
            if (effectiveSenderId !== synced.existingProfileId) {
              deleteMyProfile(effectiveSenderId)
            }
            const updatedMine = updateMyProfile(adoptedProfile)
            setMyProfiles(updatedMine)
            setActiveProfileId(adoptedProfile.id)
            setSenderProfileId(adoptedProfile.id)
            effectiveSenderId = adoptedProfile.id
            attempt = await postSend(effectiveSenderId)
          } else if (synced.error) {
            setChatError(`Could not sync your sender profile (${synced.error}).`)
            return
          }
        }

        const { res, rawText, json } = attempt
        if (res.ok && json.ok && json.message) {
          persisted = json.message
        } else if (
          res.status === 503 ||
          (res.status === 404 && !json.error) ||
          (res.status === 403 && !json.error && hasDirectClientSupabase())
        ) {
          serverUnavailable = true
        } else if (res.status === 403 && !json.error) {
          setChatError(
            'The preview session blocked this request (HTTP 403 Forbidden). Please refresh the page and try sending again.'
          )
          return
        } else {
          if (json.code === 'VERIFICATION_REQUIRED') {
            if (adminToken) {
              setAdminToken('')
            }
            void syncMyProfilesStatus().then((synced) => {
              setMyProfiles(synced)
              setSenderProfileId(getActiveProfileId())
            })
          }
          const fallbackSnippet =
            !json.error && rawText
              ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
              : ''
          setChatError(
            json.error ||
              (fallbackSnippet
                ? `Unable to send message (HTTP ${res.status}): ${fallbackSnippet}`
                : `Unable to send message right now (HTTP ${res.status || 'network'}).`)
          )
          return
        }
      } catch {
        serverUnavailable = true
      }

      if (!persisted && serverUnavailable && hasDirectClientSupabase()) {
        const { data, error } = await supabase
          .from('messages')
          .insert([
            {
              id: optimisticId,
              sender_id: effectiveSenderId,
              receiver_id: receiverId,
              content: messageContent,
            },
          ])
          .select()
          .single()

        if (!error && data) {
          persisted = data as PrivateMessage
        }
      }

      const finalMsg: PrivateMessage | null =
        persisted ||
        (serverUnavailable
          ? {
              id: optimisticId,
              sender_id: effectiveSenderId,
              receiver_id: receiverId,
              content: messageContent,
              created_at: nowIso,
            }
          : null)

      if (!finalMsg) return

      setInputText('')
      setSelectedFile(null)
      setMessages((prev) => (prev.some((m) => m.id === finalMsg.id) ? prev : [...prev, finalMsg]))
      appendLocalThreadMessage(finalMsg)
      markThreadAsSeen(effectiveSenderId, receiverId)
      broadcastRef.current?.postMessage(finalMsg)

      const preview = getMessagePreviewText(messageContent)
      const timeLabel = formatMessageTime(finalMsg.created_at)

      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.profileId === receiverId
            ? {
                ...c,
                lastMessage: preview,
                lastTime: timeLabel,
                lastTimestamp: new Date(finalMsg.created_at).getTime(),
                unreadCount: 0,
              }
            : c
        )
        updated.sort((a, b) => b.lastTimestamp - a.lastTimestamp)
        return updated
      })

      if (persisted) {
        void fetch('/api/chat/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message_id: persisted.id,
            sender_id: effectiveSenderId,
            receiver_id: receiverId,
            content: messageContent,
          }),
        }).catch(() => {})
      }
    } finally {
      setSending(false)
    }
  }

  if ((myProfiles.length === 0 || !activeSenderProfile) && !adminToken) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <BackButton onClick={onBack} label="Back to Discover" />
        <div className="bg-white rounded-3xl p-8 sm:p-12 shadow-xl border border-rose-100 text-center space-y-5">
          <div className="w-16 h-16 bg-rose-100 text-rose-700 rounded-full flex items-center justify-center mx-auto">
            <Lock className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-gray-900">Create a Profile to Chat Privately</h2>
          <p className="text-sm text-gray-600 leading-relaxed">
            Private 1-on-1 conversations and file sharing are scoped to your profile so nobody else can view your messages. Create your profile to start chatting with other app users.
          </p>
          <button
            onClick={onGoRegister}
            className="bg-rose-700 hover:bg-rose-800 text-white font-bold px-6 py-3 rounded-2xl shadow-md transition inline-flex items-center gap-2 text-sm"
          >
            <UserPlus className="w-4 h-4" /> Create Your Profile
          </button>
        </div>
      </div>
    )
  }

  if (activeSenderProfile && !isProfileVerifiedForConnect(activeSenderProfile) && !adminToken) {
    const selfieStatus = getProfileVerificationStatus(activeSenderProfile)
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <BackButton onClick={onBack} label="Back to Discover" />
        <div className="bg-white rounded-3xl p-8 sm:p-12 shadow-xl border border-rose-100 text-center space-y-5">
          <div className="w-16 h-16 bg-amber-100 text-amber-700 rounded-full flex items-center justify-center mx-auto">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-gray-900">Verify Your Profile to Chat</h2>
          <p className="text-sm text-gray-600 leading-relaxed">
            Your profile for <strong>{activeSenderProfile.full_name}</strong> is currently marked <strong>Not Verified</strong>. Choose to verify with Email (instant) or Selfie (admin review) before messaging or contacting other members.
          </p>

          {selfieStatus === 'pending' && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 rounded-2xl text-xs font-medium flex items-start gap-2 text-left">
              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Your selfie is pending admin approval. Messaging unlocks automatically once approved, or you can verify with Email right now to chat immediately.
              </span>
            </div>
          )}

          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setVerifyModalOpen(true)}
              className="min-h-[44px] bg-rose-700 hover:bg-rose-800 text-white font-bold px-6 py-3 rounded-2xl shadow-md transition inline-flex items-center gap-2 text-sm"
            >
              <MailCheck className="w-4 h-4" /> Verify with Email
            </button>
            <button
              type="button"
              onClick={() => setSelfieModalOpen(true)}
              className="min-h-[44px] bg-gray-900 hover:bg-black text-white font-bold px-6 py-3 rounded-2xl shadow-md transition inline-flex items-center gap-2 text-sm"
            >
              <Camera className="w-4 h-4 text-amber-300" />
              {selfieStatus === 'pending' ? 'Update Verification Selfie' : 'Verify with Selfie'}
            </button>
          </div>
        </div>

        <EmailVerificationModal
          isOpen={verifyModalOpen}
          profile={activeSenderProfile}
          onClose={() => setVerifyModalOpen(false)}
          onVerified={(updated) => {
            setMyProfiles(getMyProfiles())
            setSenderProfileId(updated.id)
            setVerifyModalOpen(false)
            void buildConversations(updated.id, initialChatId)
          }}
        />

        <SelfieVerificationModal
          isOpen={selfieModalOpen}
          profile={activeSenderProfile}
          onClose={() => setSelfieModalOpen(false)}
          onSubmitted={(updated) => {
            setMyProfiles(getMyProfiles())
            setSenderProfileId(updated.id)
            setSelfieModalOpen(false)
          }}
        />
      </div>
    )
  }

  const filteredConversations = conversations.filter((c) => {
    if (!searchTerm.trim()) return true
    const q = searchTerm.toLowerCase()
    return (
      c.profileName.toLowerCase().includes(q) ||
      c.village.toLowerCase().includes(q) ||
      c.municipality.toLowerCase().includes(q)
    )
  })

  const activeConversation = conversations.find((c) => c.profileId === activeChatId)
  const activeWaNumber = activeConversation ? normalizePhone(activeConversation.whatsapp) : ''

  const sharedFilesInThread = messages
    .map((m) => ({ msg: m, parsed: parseMessageContent(m.content) }))
    .filter((item) => item.parsed.isFile && item.parsed.attachment)

  const senderDisplayName = activeSenderProfile?.full_name || adminEmail || 'You'

  const handleManualRefresh = async () => {
    if (!senderProfileId || refreshingThread) return
    setRefreshingThread(true)
    try {
      await syncInboxMessages(senderProfileId)
    } finally {
      setRefreshingThread(false)
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-2 sm:px-6 lg:px-8 py-2 sm:py-6">
      <div className="mb-1 sm:mb-0">
        <BackButton onClick={onBack} label="Back to Discover" />
      </div>

      <div className="bg-white rounded-2xl sm:rounded-3xl shadow-xl border border-rose-100 overflow-hidden grid grid-cols-1 md:grid-cols-3 h-[calc(100dvh-10.5rem)] min-h-[420px] md:h-[calc(100vh-11rem)] md:min-h-[520px] max-h-[780px]">
        <div
          className={`${
            mobileView === 'thread' && activeChatId ? 'hidden md:flex' : 'flex'
          } border-r border-gray-100 flex-col bg-gray-50/50 min-h-0`}
        >
          <div className="p-4 border-b border-gray-100 bg-white space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-rose-600" /> Private Messages
                </h2>
                <p className="text-xs text-gray-500">Real-time chat & file sharing with app users</p>
              </div>
              {senderProfileId && (
                <button
                  type="button"
                  onClick={() => void handleManualRefresh()}
                  disabled={refreshingThread}
                  title="Check for new messages"
                  className="p-2 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 hover:text-rose-700 transition shrink-0"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshingThread ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>

            {activeSenderProfile ? (
              <div className="bg-rose-50/70 border border-rose-100 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-rose-700">
                    Chatting As
                  </p>
                  <p className="text-xs font-bold text-gray-900 truncate">
                    {activeSenderProfile.full_name} ({activeSenderProfile.village})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onGoMyProfile}
                  className="text-[11px] font-semibold text-rose-700 hover:underline shrink-0"
                >
                  My Profile
                </button>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    Admin Inbox
                  </p>
                  <p className="text-xs font-bold text-gray-900 truncate">{adminEmail}</p>
                </div>
                <button
                  type="button"
                  onClick={onGoMyProfile}
                  className="text-[11px] font-semibold text-rose-700 hover:underline shrink-0"
                >
                  Admin Panel
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search users..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
            {isAdminInboxEligible && (
              <div
                onClick={() => {
                  setActiveChatId(ADMIN_REPORTS_INBOX_ID)
                  setShowSharedFiles(false)
                  setMobileView('thread')
                }}
                className={`p-4 flex items-center gap-3 cursor-pointer transition border-l-4 ${
                  activeChatId === ADMIN_REPORTS_INBOX_ID
                    ? 'bg-amber-50/90 border-amber-500 ring-1 ring-inset ring-amber-200'
                    : 'bg-amber-50/35 border-amber-400 hover:bg-amber-50'
                }`}
              >
                <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 border border-amber-200">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-baseline mb-1 gap-2">
                    <h3 className="text-sm font-bold text-gray-900 truncate">
                      Safety Reports Inbox
                    </h3>
                    <span className="text-[10px] font-bold uppercase text-amber-800 shrink-0">
                      Reserved
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 truncate">
                    {adminToken
                      ? `${inboxReports.length} reserved safety report${inboxReports.length === 1 ? '' : 's'}`
                      : 'Tap to unlock & review all member reports'}
                  </p>
                </div>
                {inboxReports.length > 0 && (
                  <span className="bg-amber-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 tabular-nums">
                    {inboxReports.length}
                  </span>
                )}
              </div>
            )}
            {loadingThreads ? (
              <div className="p-6 text-center text-xs text-gray-400">Loading private chats...</div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <Users className="w-8 h-8 text-gray-300 mx-auto" />
                <p className="text-xs font-semibold text-gray-700">No contacts found</p>
                <p className="text-[11px] text-gray-500">
                  Other registered Mopani Singles users will appear here as soon as they join.
                </p>
              </div>
            ) : (
              filteredConversations.map((c) => {
                const isSelected = activeChatId === c.profileId
                return (
                  <div
                    key={c.profileId}
                    onClick={() => {
                      setActiveChatId(c.profileId)
                      setShowSharedFiles(false)
                      setChatError('')
                      setMobileView('thread')
                      markThreadAsSeen(senderProfileId, c.profileId)
                      setConversations((prev) =>
                        prev.map((item) =>
                          item.profileId === c.profileId ? { ...item, unreadCount: 0 } : item
                        )
                      )
                    }}
                    className={`p-4 flex items-center gap-3 cursor-pointer transition ${
                      isSelected ? 'bg-rose-50/90 ring-1 ring-inset ring-rose-200' : 'hover:bg-white'
                    }`}
                  >
                    <ProfileAvatar
                      src={c.profilePhoto}
                      name={c.profileName}
                      className="w-12 h-12 rounded-full shadow-sm shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline mb-1 gap-2">
                        <h3 className="text-sm font-bold text-gray-900 truncate">{c.profileName}</h3>
                        {c.lastTime && <span className="text-[10px] text-gray-400 shrink-0">{c.lastTime}</span>}
                      </div>
                      <p className="text-xs text-gray-600 truncate">{c.lastMessage}</p>
                    </div>
                    {c.unreadCount > 0 && (
                      <span className="bg-rose-600 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center shrink-0">
                        {c.unreadCount}
                      </span>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div
          className={`${
            mobileView === 'thread' && activeChatId ? 'flex' : 'hidden md:flex'
          } md:col-span-2 flex-col bg-white min-h-0`}
        >
          {activeChatId === ADMIN_REPORTS_INBOX_ID && isAdminInboxEligible ? (
            <>
              <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 bg-amber-50/50 shadow-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setMobileView('list')}
                    className="md:hidden p-2 -ml-1 rounded-xl border border-amber-200 bg-white text-gray-700 hover:bg-amber-50"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 border border-amber-200">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">Safety Reports Inbox</h3>
                    <p className="text-[11px] text-amber-800 font-medium">
                      Every member safety report is reserved here permanently for review
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {adminToken && (
                    <button
                      type="button"
                      disabled={loadingReports}
                      onClick={() => void loadInboxReports(adminToken)}
                      className="text-xs font-semibold px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 transition flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingReports ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onGoMyProfile}
                    className="text-xs font-bold px-3.5 py-2 rounded-xl bg-gray-900 hover:bg-black text-white transition flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                    Admin Dashboard
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-5 bg-gray-50/50 space-y-3">
                {!adminToken ? (
                  <form
                    onSubmit={handleUnlockReportsInbox}
                    className="max-w-sm mx-auto my-8 bg-white rounded-2xl p-6 border border-amber-200 shadow-sm space-y-3"
                  >
                    <h4 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-amber-600" /> Unlock Safety Reports Inbox
                    </h4>
                    <p className="text-xs text-gray-600">
                      Enter your admin password for <strong>{adminEmail}</strong> to view all reserved safety reports in your inbox.
                    </p>
                    {reportsError && (
                      <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-3 py-2 rounded-xl">
                        {reportsError}
                      </div>
                    )}
                    <div className="relative">
                      <input
                        required
                        type={showAdminPasscode ? 'text' : 'password'}
                        placeholder="Admin password"
                        value={adminPasscodeInput}
                        onChange={(e) => setAdminPasscodeInput(e.target.value)}
                        className="w-full min-h-[42px] border border-gray-300 rounded-xl pl-3 pr-10 py-2 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPasscode((prev) => !prev)}
                        aria-label={showAdminPasscode ? 'Hide admin password' : 'Show admin password'}
                        title={showAdminPasscode ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-500 hover:text-gray-800 rounded-lg hover:bg-gray-100 transition"
                      >
                        {showAdminPasscode ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={unlockingAdmin}
                      className="w-full min-h-[42px] bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white font-bold rounded-xl text-xs transition"
                    >
                      {unlockingAdmin ? 'Unlocking...' : 'Unlock Reports Inbox'}
                    </button>
                  </form>
                ) : loadingReports ? (
                  <div className="text-center py-12 text-xs text-gray-500">
                    Loading reserved safety reports...
                  </div>
                ) : reportsError ? (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-xl">
                    {reportsError}
                  </div>
                ) : inboxReports.length === 0 ? (
                  <div className="text-center py-16 space-y-2 text-gray-500">
                    <ShieldCheck className="w-10 h-10 text-emerald-500 mx-auto" />
                    <p className="text-sm font-bold text-gray-800">No Safety Reports Yet</p>
                    <p className="text-xs text-gray-500 max-w-sm mx-auto">
                      Whenever any member submits a safety report, it will be reserved permanently right here in your Inbox.
                    </p>
                  </div>
                ) : (
                  inboxReports.map((r, idx) => (
                    <div
                      key={r.id || idx}
                      className="bg-white rounded-2xl p-4 border border-amber-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3">
                        <ProfileAvatar
                          src={r.reported_photo_url || ''}
                          name={r.reported_name || r.reported_id}
                          className="w-10 h-10 rounded-full shrink-0 border border-amber-200"
                          textSizeClass="text-xs"
                        />
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-amber-900 flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              {r.reported_name || `Member ${r.reported_id}`}
                            </span>
                            {r.reported_village && (
                              <span className="text-gray-500">
                                · {r.reported_village}, {r.reported_municipality}
                              </span>
                            )}
                            {r.reported_is_banned && (
                              <span className="bg-red-100 text-red-700 font-bold px-2 py-0.5 rounded-full text-[10px]">
                                Banned
                              </span>
                            )}
                            <span className="text-gray-400">
                              · {new Date(r.created_at || Date.now()).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-sm text-gray-800 font-medium">"{r.reason}"</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
                        {!r.reported_is_banned && (
                          <button
                            type="button"
                            disabled={banningReportId === r.reported_id}
                            onClick={() => void handleBanReportedUserFromInbox(r.reported_id)}
                            className="min-h-[36px] bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white px-3 py-1.5 rounded-xl text-xs font-semibold transition flex items-center gap-1"
                          >
                            <Ban className="w-3.5 h-3.5" /> Ban User
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : activeConversation ? (
            <>
              <div className="p-3 sm:p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 bg-white shadow-xs shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileView('list')}
                    className="md:hidden p-2 -ml-1 rounded-xl border border-gray-200 text-gray-700 hover:bg-gray-50 shrink-0"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <ProfileAvatar
                    src={activeConversation.profilePhoto}
                    name={activeConversation.profileName}
                    className="w-10 h-10 rounded-full shadow-xs shrink-0"
                    textSizeClass="text-xs"
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5 truncate">
                      <span className="truncate">{activeConversation.profileName}</span>
                      {activeConversation.isVerified && (
                        <BadgeCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Verified profile" />
                      )}
                    </h3>
                    <p className="text-[11px] text-rose-600 font-medium flex items-center gap-1 truncate">
                      <Lock className="w-3 h-3 shrink-0" /> Private chat · {activeConversation.village}, {activeConversation.municipality}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={refreshingThread}
                    onClick={() => void handleManualRefresh()}
                    title="Refresh messages"
                    className="p-2 rounded-xl border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingThread ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSharedFiles((prev) => !prev)}
                    className={`text-xs font-semibold px-3 py-2 rounded-xl transition flex items-center gap-1.5 border ${
                      showSharedFiles
                        ? 'bg-rose-50 border-rose-300 text-rose-800'
                        : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Files ({sharedFilesInThread.length})
                  </button>

                  {activeWaNumber && (
                    <a
                      href={`https://wa.me/${activeWaNumber}?text=Hi%20${encodeURIComponent(activeConversation.profileName)},%20messaging%20you%20from%20Mopani%20Singles-v2!`}
                      target="_blank"
                      rel="noreferrer"
                      className="bg-rose-600 text-white text-xs font-semibold px-3.5 py-2 rounded-xl shadow-xs hover:bg-rose-700 transition flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-4 h-4 fill-white text-rose-600" /> WhatsApp
                    </a>
                  )}
                </div>
              </div>

              {showSharedFiles ? (
                <div className="flex-1 overflow-y-auto p-5 bg-gray-50/50 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-gray-900">
                      Shared Files with {activeConversation.profileName}
                    </h4>
                    <button
                      onClick={() => setShowSharedFiles(false)}
                      className="text-xs text-rose-700 font-semibold hover:underline"
                    >
                      Back to Messages
                    </button>
                  </div>
                  {sharedFilesInThread.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center text-xs text-gray-500">
                      No files shared in this conversation yet. Use the paperclip button below to upload and share photos or documents via Supabase Storage.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {sharedFilesInThread.map(({ msg, parsed }) => {
                        const file = parsed.attachment!
                        const isImage = file.mime?.startsWith('image/')
                        return (
                          <div
                            key={msg.id}
                            className="bg-white border border-rose-100 rounded-2xl p-3 flex items-center gap-3 shadow-xs"
                          >
                            {isImage ? (
                              <img
                                src={file.url}
                                alt={file.name}
                                className="w-14 h-14 rounded-xl object-cover shrink-0 bg-gray-100"
                              />
                            ) : (
                              <div className="w-14 h-14 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
                                <FileText className="w-6 h-6" />
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold text-gray-900 truncate">{file.name}</p>
                              <p className="text-[11px] text-gray-500">
                                {formatFileSize(file.size)} • {formatMessageTime(msg.created_at)}
                              </p>
                              <a
                                href={file.url}
                                target="_blank"
                                rel="noreferrer"
                                download={file.name}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline mt-1"
                              >
                                <Download className="w-3 h-3" /> Open / Download
                              </a>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3 bg-gradient-to-b from-gray-50/50 to-rose-50/20">
                  {messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
                      <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
                        <Lock className="w-5 h-5" />
                      </div>
                      <p className="text-sm font-bold text-gray-800">
                        Private conversation with {activeConversation.profileName}
                      </p>
                      <p className="text-xs text-gray-500 mt-1 max-w-sm">
                        Only {senderDisplayName} and {activeConversation.profileName} can see messages and files in this thread. Send a message or attach a file below.
                      </p>
                    </div>
                  ) : (
                    messages.map((m) => {
                      const isMe = m.sender_id === senderProfileId
                      const parsed = parseMessageContent(m.content)
                      const attachment = parsed.attachment
                      const isImage = attachment?.mime?.startsWith('image/')

                      return (
                        <div key={m.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[78%] rounded-2xl px-4 py-3 shadow-sm text-sm ${
                              isMe
                                ? 'bg-rose-700 text-white rounded-br-xs'
                                : 'bg-white text-gray-800 border border-rose-100 rounded-bl-xs'
                            }`}
                          >
                            {attachment && (
                              <div className="mb-2">
                                {isImage ? (
                                  <a
                                    href={attachment.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="block overflow-hidden rounded-xl border border-black/10"
                                  >
                                    <img
                                      src={attachment.url}
                                      alt={attachment.name}
                                      className="max-h-60 w-auto object-cover rounded-xl"
                                    />
                                  </a>
                                ) : (
                                  <a
                                    href={attachment.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    download={attachment.name}
                                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition ${
                                      isMe
                                        ? 'bg-rose-800/80 border-rose-500/40 text-white hover:bg-rose-800'
                                        : 'bg-rose-50/70 border-rose-200 text-gray-900 hover:bg-rose-100/70'
                                    }`}
                                  >
                                    <FileText className="w-5 h-5 shrink-0" />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-bold truncate">{attachment.name}</p>
                                      <p className={`text-[10px] ${isMe ? 'text-rose-200' : 'text-gray-500'}`}>
                                        {formatFileSize(attachment.size)}
                                      </p>
                                    </div>
                                    <Download className="w-4 h-4 shrink-0" />
                                  </a>
                                )}
                              </div>
                            )}

                            {parsed.text && <p className="leading-relaxed break-words">{parsed.text}</p>}

                            <div
                              className={`flex items-center justify-end gap-1 text-[10px] mt-1 ${
                                isMe ? 'text-rose-200' : 'text-gray-400'
                              }`}
                            >
                              <span>{formatMessageTime(m.created_at)}</span>
                              {isMe && <CheckCheck className="w-3.5 h-3.5 text-rose-300" />}
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}

              <div className="border-t border-gray-100 bg-white p-2.5 sm:p-3 space-y-2 shrink-0">
                {chatError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-3 py-2 rounded-xl flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="flex-1 min-w-0 break-words">{chatError}</span>
                    <button onClick={() => setChatError('')} className="text-red-500 hover:text-red-700 shrink-0">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {selectedFile && (
                  <div className="bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-rose-700 shrink-0" />
                      <span className="text-xs font-semibold text-gray-900 truncate">{selectedFile.name}</span>
                      <span className="text-[11px] text-gray-500 shrink-0">
                        ({formatFileSize(selectedFile.size)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      className="text-gray-500 hover:text-red-600 p-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {!senderProfileId ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-3">
                    <span>Create or restore your member profile in My Profile to send direct 1-on-1 messages.</span>
                    <button
                      type="button"
                      onClick={onGoMyProfile}
                      className="font-bold text-rose-700 hover:underline shrink-0"
                    >
                      Go to My Profile
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSendMessage} className="flex gap-1.5 sm:gap-2 items-center min-w-0">
                    <input
                      ref={fileInputRef}
                      type="file"
                      onChange={handleFilePick}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach photo or file"
                      className="p-2.5 sm:p-3 rounded-xl border border-gray-200 text-gray-600 hover:text-rose-700 hover:border-rose-300 hover:bg-rose-50 transition shrink-0"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      placeholder={`Message ${activeConversation.profileName}...`}
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      className="flex-1 min-w-0 border border-gray-200 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                    />
                    <button
                      type="submit"
                      disabled={sending || (!inputText.trim() && !selectedFile)}
                      className="bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-semibold px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-xl shadow-md transition flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm shrink-0"
                    >
                      <Send className="w-4 h-4" /> {sending ? 'Sending...' : 'Send'}
                    </button>
                  </form>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-gray-400 text-sm px-6 text-center">
              Select a profile from the sidebar to start a private conversation.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
