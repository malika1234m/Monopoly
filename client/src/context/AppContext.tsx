import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  API_BASE,
  ApiError,
  apiRequest,
  detectDefaultRegion,
  fetchPlatformStats,
  type ChatMsg,
  type PartyState,
  type PlatformStats,
  type QueueStatus,
  type UserProfile,
} from '../lib/api';
import { sounds } from '../audio/sounds';
import type { TokenId } from '@monopoly/engine';

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'error' | 'warning';
  message: string;
}

interface AppContextValue {
  token: string | null;
  user: UserProfile | null;
  loadingAuth: boolean;
  socket: Socket | null;
  socketConnected: boolean;
  stats: PlatformStats;
  queueStatus: QueueStatus;
  party: PartyState | null;
  activeMatchId: string | null;
  matchedNotification: { matchId: string; mode: string; region: string } | null;
  clearMatchedNotification: () => void;
  blockedUserIds: string[];
  globalChat: ChatMsg[];
  toasts: ToastItem[];
  pushToast: (message: string, type?: ToastItem['type']) => void;
  dismissToast: (id: string) => void;
  soundEnabled: boolean;
  toggleSound: () => void;
  reducedMotion: boolean;
  toggleReducedMotion: () => void;
  boardTheme: string;
  setBoardTheme: (theme: string) => void;
  loginAsGuest: (username?: string, preferredRegion?: string) => Promise<UserProfile>;
  loginWithPassword: (identifier: string, password: string) => Promise<UserProfile>;
  registerAccount: (input: {
    username: string;
    email: string;
    password: string;
    preferredRegion: string;
    preferredToken: TokenId;
  }) => Promise<UserProfile>;
  logout: () => void;
  refreshUser: () => Promise<boolean>;
  updateProfile: (patch: {
    username?: string;
    avatar?: string;
    preferredToken?: TokenId;
    preferredRegion?: string;
  }) => Promise<UserProfile>;
  blockUser: (blockedUserId: string) => Promise<void>;
  unblockUser: (blockedUserId: string) => Promise<void>;
  reportUser: (input: {
    reportedUserId: string;
    matchId?: string;
    reason: 'harassment' | 'cheating' | 'stalling' | 'inappropriate_name' | 'other';
    details: string;
  }) => Promise<void>;
  setActiveMatchId: (id: string | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const TOKEN_STORAGE_KEY = 'boulevard_session_token';
const SOUND_KEY = 'boulevard_sound';
const MOTION_KEY = 'boulevard_reduced_motion';
const THEME_KEY = 'boulevard_board_theme';

const DEFAULT_QUEUE: QueueStatus = {
  inQueue: false,
  playersFound: 0,
  targetPlayers: 4,
  waitStage: 'regional',
  elapsedSec: 0,
  status: 'idle',
};

const DEFAULT_STATS: PlatformStats = {
  onlinePlayers: 0,
  queuedPlayers: 0,
  queueBreakdown: { online: 0, quick: 0, total: 0 },
  activeMatches: 0,
  completedMatches: 0,
  totalUsers: 0,
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_STORAGE_KEY));
  const currentToken = useRef(token);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)));
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [stats, setStats] = useState<PlatformStats>(DEFAULT_STATS);
  const [queueStatus, setQueueStatus] = useState<QueueStatus>(DEFAULT_QUEUE);
  const [party, setParty] = useState<PartyState | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [matchedNotification, setMatchedNotification] = useState<{
    matchId: string;
    mode: string;
    region: string;
  } | null>(null);
  const [blockedUserIds, setBlockedUserIds] = useState<string[]>([]);
  const [globalChat, setGlobalChat] = useState<ChatMsg[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem(SOUND_KEY) !== 'false');
  const [reducedMotion, setReducedMotion] = useState(
    () => localStorage.getItem(MOTION_KEY) === 'true',
  );
  const [boardTheme, setBoardThemeState] = useState(
    () => localStorage.getItem(THEME_KEY) || 'classic-emerald',
  );

  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    sounds.enabled = soundEnabled;
    localStorage.setItem(SOUND_KEY, String(soundEnabled));
  }, [soundEnabled]);

  useEffect(() => {
    localStorage.setItem(MOTION_KEY, String(reducedMotion));
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
  }, [reducedMotion]);

  const setBoardTheme = useCallback((theme: string) => {
    setBoardThemeState(theme);
    localStorage.setItem(THEME_KEY, theme);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, type, message }]);
    if (type !== 'error') {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    }
  }, []);

  // Load initial real platform stats
  useEffect(() => {
    fetchPlatformStats()
      .then((s) => setStats(s))
      .catch(() => {});
  }, []);

  const clearSession = useCallback(() => {
    currentToken.current = null;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
    setParty(null);
    setQueueStatus(DEFAULT_QUEUE);
    setActiveMatchId(null);
    setMatchedNotification(null);
    setBlockedUserIds([]);
  }, []);

  const refreshUser = useCallback(async () => {
    if (!token) {
      setLoadingAuth(false);
      return true;
    }
    try {
      const me = await apiRequest<{
        user: UserProfile;
        activeMatchId: string | null;
        blockedUserIds: string[];
        party: PartyState | null;
        queueStatus: QueueStatus;
      }>('/api/v1/auth/me', { token });
      if (currentToken.current !== token) return true;
      setUser(me.user);
      setActiveMatchId(me.activeMatchId);
      setBlockedUserIds(me.blockedUserIds);
      setParty(me.party);
      setQueueStatus(me.queueStatus);
      return true;
    } catch (error) {
      if (currentToken.current !== token) return true;
      if (error instanceof ApiError && error.status === 401) {
        clearSession();
        return true;
      }
      return false;
    } finally {
      if (currentToken.current === token) setLoadingAuth(false);
    }
  }, [token, clearSession]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1000;
    const refresh = async () => {
      if (!(await refreshUser()) && !stopped) {
        timer = setTimeout(refresh, delay);
        delay = Math.min(delay * 2, 30_000);
      }
    };
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refreshUser]);

  // Real-time Socket.IO connection lifecycle
  useEffect(() => {
    if (!token || !user) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
        setSocket(null);
        setSocketConnected(false);
      }
      return;
    }

    const wsUrl = API_BASE || window.location.origin;
    const sock = io(wsUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 20,
      reconnectionDelay: 1000,
    });

    socketRef.current = sock;

    let socketReady = false;
    const activateSocket = (session: { activeMatchId?: string | null }) => {
      if (socketReady || socketRef.current !== sock || !sock.connected) return;
      socketReady = true;
      if (session?.activeMatchId !== undefined) setActiveMatchId(session.activeMatchId);
      setSocket(sock);
      setSocketConnected(true);
      sock.emit('chat:history', { channel: 'global' });
    };

    sock.on('session:ready', activateSocket);

    sock.on('disconnect', () => {
      socketReady = false;
      setSocket(null);
      setSocketConnected(false);
    });

    sock.on('lobby:stats', (payload: Partial<PlatformStats>) => {
      setStats((prev) => ({ ...prev, ...payload }));
    });

    sock.on('queue:status', (status: QueueStatus) => {
      setQueueStatus(status);
    });

    sock.on('party:update', (payload: { party: PartyState | null }) => {
      setParty(payload.party);
    });

    sock.on('match:found', (payload: { matchId: string; mode: string; region: string }) => {
      sounds.purchase();
      setQueueStatus(DEFAULT_QUEUE);
      setActiveMatchId(payload.matchId);
      setMatchedNotification(payload);
      pushToast('Match found! Entering table...', 'success');
    });

    sock.on('notification', (n: { type: string; message: string }) => {
      if (n.type === 'your_turn') sounds.cashChime();
      else if (n.type === 'trade_proposal') sounds.auctionBid();
      else if (n.type === 'player_disconnected') sounds.alert();
      pushToast(n.message, n.type === 'player_disconnected' ? 'warning' : 'info');
    });

    sock.on('chat:history', (payload: { channel: string; messages: ChatMsg[] }) => {
      if (payload.channel === 'global') {
        setGlobalChat(payload.messages);
      }
    });

    sock.on('chat:message', (msg: ChatMsg) => {
      if (msg.channel === 'global') {
        setGlobalChat((prev) => [...prev.slice(-49), msg]);
      }
    });

    return () => {
      sock.disconnect();
      socketRef.current = null;
      setSocket(null);
      setSocketConnected(false);
    };
  }, [token, user?.id, pushToast]);

  const persistSession = (newToken: string, newUser: UserProfile) => {
    currentToken.current = newToken;
    localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
    setLoadingAuth(false);
  };

  const loginAsGuest = async (username?: string, preferredRegion?: string) => {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/v1/auth/guest', {
      method: 'POST',
      body: { username: username || undefined, preferredRegion: preferredRegion || detectDefaultRegion() },
    });
    persistSession(res.token, res.user);
    return res.user;
  };

  const loginWithPassword = async (identifier: string, password: string) => {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/v1/auth/login', {
      method: 'POST',
      body: { identifier, password },
    });
    persistSession(res.token, res.user);
    return res.user;
  };

  const registerAccount = async (input: {
    username: string;
    email: string;
    password: string;
    preferredRegion: string;
    preferredToken: TokenId;
  }) => {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/v1/auth/register', {
      method: 'POST',
      body: input,
    });
    persistSession(res.token, res.user);
    return res.user;
  };

  const logout = () => {
    if (token) {
      void apiRequest('/api/v1/auth/logout', { method: 'POST', token }).catch(() => {
        // Local logout still takes effect when the server cannot be reached.
      });
    }
    clearSession();
  };

  const updateProfile = async (patch: {
    username?: string;
    avatar?: string;
    preferredToken?: TokenId;
    preferredRegion?: string;
  }) => {
    const res = await apiRequest<{ user: UserProfile }>('/api/v1/profile', {
      method: 'PATCH',
      body: patch,
      token,
    });
    setUser(res.user);
    pushToast('Profile updated.', 'success');
    return res.user;
  };

  const blockUser = async (blockedUserId: string) => {
    const res = await apiRequest<{ blockedUserIds: string[] }>('/api/v1/moderation/block', {
      method: 'POST',
      body: { blockedUserId },
      token,
    });
    setBlockedUserIds(res.blockedUserIds);
    pushToast('Player blocked and muted.', 'info');
  };

  const unblockUser = async (blockedUserId: string) => {
    const res = await apiRequest<{ blockedUserIds: string[] }>(
      `/api/v1/moderation/block/${blockedUserId}`,
      { method: 'DELETE', token },
    );
    setBlockedUserIds(res.blockedUserIds);
    pushToast('Player unblocked.', 'info');
  };

  const reportUser = async (input: {
    reportedUserId: string;
    matchId?: string;
    reason: 'harassment' | 'cheating' | 'stalling' | 'inappropriate_name' | 'other';
    details: string;
  }) => {
    await apiRequest('/api/v1/moderation/report', { method: 'POST', body: input, token });
    pushToast('Report submitted to moderation team.', 'success');
  };

  return (
    <AppContext.Provider
      value={{
        token,
        user,
        loadingAuth,
        socket,
        socketConnected,
        stats,
        queueStatus,
        party,
        activeMatchId,
        matchedNotification,
        clearMatchedNotification: () => setMatchedNotification(null),
        blockedUserIds,
        globalChat,
        toasts,
        pushToast,
        dismissToast,
        soundEnabled,
        toggleSound: () => setSoundEnabled((v) => !v),
        reducedMotion,
        toggleReducedMotion: () => setReducedMotion((v) => !v),
        boardTheme,
        setBoardTheme,
        loginAsGuest,
        loginWithPassword,
        registerAccount,
        logout,
        refreshUser,
        updateProfile,
        blockUser,
        unblockUser,
        reportUser,
        setActiveMatchId,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
