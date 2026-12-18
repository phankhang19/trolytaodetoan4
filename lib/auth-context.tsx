'use client';

import { getGuestToken } from './guest-session';
import { apiFetch } from './api-url';
import { normalizePresentation, fontCssFamily } from './presentation-preferences';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  loginWithGoogle,
  loginWithGoogleRedirect,
  checkGoogleRedirectResult,
  logoutTeacher,
  loadUserProfileLocalFirst,
  saveUserProfileLocalFirst,
  flushPersonalCloudWrites
} from './firebase';
import {
  TeacherGender,
  TeacherHonorific,
  TeacherProfile,
  normalizeTeacherGender,
  resolveOnboardingResumeStep,
  resolveTeacherTitle
} from './types';


export { normalizeTeacherGender, resolveOnboardingResumeStep, resolveTeacherTitle };
export type { TeacherGender, TeacherHonorific };

export interface GeminiKeyStatusState {
  connected: boolean;
  last4: string | null;
  maskedKey: string | null;
  updatedAt: string | null;
  lastVerifiedAt: string | null;
  loading: boolean;
  cachedDuringOutage?: boolean;
}

const DEFAULT_GEMINI_KEY_STATUS: GeminiKeyStatusState = {
  connected: false,
  last4: null,
  maskedKey: null,
  updatedAt: null,
  lastVerifiedAt: null,
  loading: false
};

interface AuthContextType {
  user: User | null;
  teacherProfile: TeacherProfile | null;
  loading: boolean;
  isProfileLoaded: boolean;
  isAuthenticated: boolean;
  isGoogleAuthenticated: boolean;
  isGuest: boolean;
  guestOwner: string | null;
  confirmGuest: () => void;
  presentationPreferences: ReturnType<typeof normalizePresentation>;
  updateGuestPresentation: (partial: Partial<ReturnType<typeof normalizePresentation>>) => void;
  needsOnboarding: boolean;
  needsGeminiConnect: boolean;
  geminiKeyStatus: GeminiKeyStatusState;
  refreshGeminiKeyStatus: () => Promise<void>;
  setNeedsOnboarding: (b: boolean) => void;
  saveOnboardingStep: (profile: Partial<TeacherProfile>, nextStep: number) => Promise<void>;
  completeOnboarding: (profile: Partial<TeacherProfile>) => Promise<void>;
  signInGoogle: () => Promise<void>;
  signInGoogleRedirectFlow: () => Promise<void>;
  signOutUser: () => Promise<void>;
  updateProfile: (profile: Partial<TeacherProfile>) => Promise<void>;
  updateTeacherProfile: (profile: Partial<TeacherProfile>) => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  teacherProfile: null,
  loading: true,
  isProfileLoaded: false,
  isAuthenticated: false,
  isGoogleAuthenticated: false,
  isGuest: false, guestOwner: null, confirmGuest: () => {},
  presentationPreferences: normalizePresentation(), updateGuestPresentation: () => {},
  needsOnboarding: false,
  needsGeminiConnect: false,
  geminiKeyStatus: DEFAULT_GEMINI_KEY_STATUS,
  refreshGeminiKeyStatus: async () => {},
  setNeedsOnboarding: () => {},
  saveOnboardingStep: async () => {},
  completeOnboarding: async () => {},
  signInGoogle: async () => {},
  signInGoogleRedirectFlow: async () => {},
  signOutUser: async () => {},
  updateProfile: async () => {},
  updateTeacherProfile: async () => {},
  getIdToken: async () => null
});

function clearLegacyDemoKeys() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('mascos_demo_user');
    localStorage.removeItem('mascos_demo_profile');
    localStorage.removeItem('toan4_guest_mode_v1');
  } catch {
    // ignore storage access errors
  }
}

function clearAccountTemporaryStorage(
  preserveUid?: string | null,
  options: { clearScopedTempKeys?: boolean } = {}
) {
  if (typeof window === 'undefined') return;
  clearLegacyDemoKeys();
  if (!options.clearScopedTempKeys) return;
  try {
    const ssKeysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (!k) continue;
      const isScopedTemp = k.startsWith('toan4:temp:');
      const isOtherAccountSession =
        k.startsWith('toan4:account:') && (!preserveUid || !k.startsWith(`toan4:account:${preserveUid}:`));
      if (isScopedTemp || isOtherAccountSession) {
        ssKeysToRemove.push(k);
      }
    }
    for (const k of ssKeysToRemove) {
      sessionStorage.removeItem(k);
    }
  } catch {
    // ignore storage access errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [guestOwner, setGuestOwner] = useState<string | null>(null);
  const [guestPresentation,setGuestPresentation]=useState(()=>normalizePresentation());
  const updateGuestPresentation=useCallback((partial:Partial<ReturnType<typeof normalizePresentation>>)=>setGuestPresentation(prev=>normalizePresentation({...prev,...partial})),[]);
  const confirmGuest = useCallback(() => setGuestOwner(getGuestToken()), []);
  const [user, setUser] = useState<User | null>(null);
  const [teacherProfile, setTeacherProfile] = useState<TeacherProfile | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isProfileLoaded, setIsProfileLoaded] = useState(false);
  const geminiStatusRequest = React.useRef(0);
  const [geminiKeyStatus, setGeminiKeyStatus] = useState<GeminiKeyStatusState>(
    DEFAULT_GEMINI_KEY_STATUS
  );

  const fetchGeminiKeyStatusForToken = useCallback(async (firebaseUser: User | null) => {
    const requestId=++geminiStatusRequest.current;
    const setStatus=(value:GeminiKeyStatusState)=>{if(requestId===geminiStatusRequest.current&&auth.currentUser?.uid===firebaseUser?.uid)setGeminiKeyStatus(value);};
    if (!firebaseUser) {
      setStatus(DEFAULT_GEMINI_KEY_STATUS);
      return;
    }
    setGeminiKeyStatus((prev) => ({ ...prev, loading: true }));
    try {
      const token = await firebaseUser.getIdToken();
      if (!token) {
        setStatus(DEFAULT_GEMINI_KEY_STATUS);
        return;
      }
      const res = await apiFetch('/api/teacher/gemini-key', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 5000
      });
      if (!res.ok) {
        setStatus(DEFAULT_GEMINI_KEY_STATUS);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setStatus({
        loading: false,
        connected: Boolean(data?.connected),
        last4: data?.last4 || null,
        maskedKey: data?.maskedKey || null,
        updatedAt: data?.updatedAt || null,
        lastVerifiedAt: data?.lastVerifiedAt || null,
        cachedDuringOutage: Boolean(data?.cachedDuringOutage)
      });
    } catch {
      setStatus(DEFAULT_GEMINI_KEY_STATUS);
    }
  }, []);

  const refreshGeminiKeyStatus = useCallback(async () => {
    await fetchGeminiKeyStatusForToken(user);
  }, [fetchGeminiKeyStatusForToken, user]);

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (!user) return guestOwner;
    try {
      return await user.getIdToken();
    } catch {
      return null;
    }
  }, [user, guestOwner]);

  useEffect(() => {
    let activeAuthReqId = 0;
    try { localStorage.removeItem('toan4_guest_mode_v1'); } catch { /* storage may be unavailable */ }
    void checkGoogleRedirectResult();

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      const reqId = ++activeAuthReqId;

      if (firebaseUser) {
        setIsProfileLoaded(false);
        setLoading(true);
        // Never unlock the workspace for a Firebase anonymous, password or custom-token session.
        // Server APIs and Firestore separately enforce the same verified provider claim.
        let signedInWithGoogle = false;
        try {
          const tokenResult = await firebaseUser.getIdTokenResult();
          signedInWithGoogle = !firebaseUser.isAnonymous && tokenResult.signInProvider === 'google.com';
        } catch { /* fail closed */ }
        if (reqId !== activeAuthReqId) return;
        if (!signedInWithGoogle) {
          setUser(null);
          setTeacherProfile(null);
          setNeedsOnboarding(false);
          setGeminiKeyStatus(DEFAULT_GEMINI_KEY_STATUS);
          clearAccountTemporaryStorage(null, { clearScopedTempKeys: true });
          try { await logoutTeacher(); } catch { /* still keep the workspace locked */ }
          if (reqId === activeAuthReqId) {
            setIsProfileLoaded(true);
            setLoading(false);
          }
          return;
        }
        // Cloud health is measured by the actual optional sync, not an extra billed read.
        setTeacherProfile((prev) => (prev && prev.userId === firebaseUser.uid ? prev : null));
        setNeedsOnboarding(false);
        clearAccountTemporaryStorage(firebaseUser.uid, { clearScopedTempKeys: false });
        setGuestOwner(null);
        setGuestPresentation(normalizePresentation());
        setUser(firebaseUser);
        void fetchGeminiKeyStatusForToken(firebaseUser);
        try {
          const profile = await loadUserProfileLocalFirst(firebaseUser.uid);
          if (reqId !== activeAuthReqId) return;

          const hasAllRequiredFields = Boolean(
            profile &&
              profile.isOnboarded &&
              profile.displayName?.trim() &&
              profile.schoolName?.trim()
          );

          if (profile && hasAllRequiredFields) {
            const normGender = normalizeTeacherGender(profile.gender);
            const normHonorific = resolveTeacherTitle(normGender);
            setTeacherProfile({
              ...profile,
              userId: firebaseUser.uid,
              gender: normGender,
              honorific: normHonorific
            });
            setNeedsOnboarding(false);
          } else {
            const resumeStep = resolveOnboardingResumeStep(profile);
            const normGender = normalizeTeacherGender(profile?.gender);
            const draftProfile: TeacherProfile = {
              userId: firebaseUser.uid,
              email: firebaseUser.email || '',
              displayName: profile?.displayName ?? firebaseUser.displayName ?? '',
              gender: normGender,
              honorific: resolveTeacherTitle(normGender),
              schoolName: profile?.schoolName || '',
              schoolYear: profile?.schoolYear || '2026 - 2027',
              grade: 'Lớp 4',
              defaultDuration: profile?.defaultDuration || 40,
              isOnboarded: false,
              onboardingStep: resumeStep,
              savedTemplates: profile?.savedTemplates || [],
              personalQuestionBank: profile?.personalQuestionBank || [],
              savedIllustrations: profile?.savedIllustrations || [],
              createdAt: profile?.createdAt || new Date().toISOString(),
              updatedAt: profile?.updatedAt || new Date().toISOString()
            };
            setTeacherProfile(draftProfile);
            setNeedsOnboarding(true);
          }
        } catch (e) {
          if (reqId !== activeAuthReqId) return;
          console.warn('Failed to load user profile from Firestore:', e);
          const fallbackDraft: TeacherProfile = {
            userId: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || '',
            gender: 'Không chia sẻ',
            honorific: 'Thầy/Cô',
            schoolName: '',
            schoolYear: '2026 - 2027',
            grade: 'Lớp 4',
            defaultDuration: 40,
            isOnboarded: false,
            onboardingStep: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          setTeacherProfile(fallbackDraft);
          setNeedsOnboarding(true);
        }
        if (reqId === activeAuthReqId) {
          setIsProfileLoaded(true);
          setLoading(false);
        }
        return;
      }

      clearAccountTemporaryStorage(null, { clearScopedTempKeys: false });
      setUser(null);
      setTeacherProfile(null);
      setNeedsOnboarding(false);
      setGeminiKeyStatus(DEFAULT_GEMINI_KEY_STATUS);
      setIsProfileLoaded(true);
      setLoading(false);
    });

    return () => { activeAuthReqId++; unsubscribe(); };
  }, [fetchGeminiKeyStatusForToken]);

  const saveOnboardingStep = async (profileData: Partial<TeacherProfile>, nextStep: number) => {
    if (!user) {
      throw new Error('Vui lòng đăng nhập tài khoản Google để lưu hồ sơ.');
    }
    const baseId = user.uid;
    const normGender = normalizeTeacherGender(
      profileData.gender !== undefined ? profileData.gender : teacherProfile?.gender
    );
    const derivedHonorific = resolveTeacherTitle(normGender);

    const updated: TeacherProfile = {
      ...(teacherProfile || {}),
      ...profileData,
      userId: baseId,
      email: user.email || teacherProfile?.email || '',
      displayName:
        profileData.displayName !== undefined
          ? profileData.displayName
          : teacherProfile?.displayName || user.displayName || '',
      gender: normGender,
      honorific: derivedHonorific,
      schoolName:
        profileData.schoolName !== undefined
          ? profileData.schoolName
          : teacherProfile?.schoolName || '',
      schoolYear:
        profileData.schoolYear !== undefined
          ? profileData.schoolYear
          : teacherProfile?.schoolYear || '2026 - 2027',
      grade: 'Lớp 4',
      defaultDuration: profileData.defaultDuration || teacherProfile?.defaultDuration || 40,
      isOnboarded: false,
      onboardingStep: nextStep,
      updatedAt: new Date().toISOString(),
      createdAt: teacherProfile?.createdAt || new Date().toISOString()
    } as TeacherProfile;

    await saveUserProfileLocalFirst(updated);
    setTeacherProfile(updated);
  };

  const completeOnboarding = async (profileData: Partial<TeacherProfile>) => {
    if (!user) {
      throw new Error('Không tìm thấy tài khoản Google đã xác thực để lưu hồ sơ.');
    }
    const baseId = user.uid;
    const cleanName = (profileData.displayName ?? teacherProfile?.displayName ?? '').trim();
    const cleanSchool = (profileData.schoolName ?? teacherProfile?.schoolName ?? '').trim();

    if (!cleanName) {
      throw new Error('Vui lòng nhập đầy đủ họ và tên giáo viên trước khi hoàn tất.');
    }
    if (!cleanSchool) {
      throw new Error('Vui lòng nhập tên trường tiểu học trước khi hoàn tất.');
    }

    const normGender = normalizeTeacherGender(
      profileData.gender !== undefined ? profileData.gender : teacherProfile?.gender
    );
    const derivedHonorific = resolveTeacherTitle(normGender);

    const updated: TeacherProfile = {
      ...(teacherProfile || {}),
      ...profileData,
      userId: baseId,
      email: user.email || teacherProfile?.email || '',
      displayName: cleanName,
      gender: normGender,
      honorific: derivedHonorific,
      schoolName: cleanSchool,
      schoolYear: profileData.schoolYear || teacherProfile?.schoolYear || '2026 - 2027',
      grade: 'Lớp 4',
      defaultDuration: profileData.defaultDuration || teacherProfile?.defaultDuration || 40,
      isOnboarded: true,
      onboardingStep: 5,
      updatedAt: new Date().toISOString(),
      createdAt: teacherProfile?.createdAt || new Date().toISOString()
    } as TeacherProfile;

    await saveUserProfileLocalFirst(updated);
    setTeacherProfile(updated);
    setNeedsOnboarding(false);
  };

  const signInGoogle = async () => {
    try {
      // onAuthStateChanged unlocks the workspace only after the Google provider is checked.
      await loginWithGoogle();
    } catch (error) {
      console.error('Google Sign-In Error:', error);
      throw error;
    }
  };

  const signInGoogleRedirectFlow = async () => {
    await loginWithGoogleRedirect();
  };

  const signOutUser = async () => {
    clearAccountTemporaryStorage(null, { clearScopedTempKeys: true });
    setUser(null);
    setTeacherProfile(null);
    setNeedsOnboarding(false);
    setGeminiKeyStatus(DEFAULT_GEMINI_KEY_STATUS);
    try {
      await logoutTeacher();
    } catch (e) {
      console.warn('Sign out warning:', e);
    }
  };

  const updateProfile = async (partial: Partial<TeacherProfile>) => {
    if (!teacherProfile || !user || auth.currentUser?.uid!==user.uid || teacherProfile.userId!==user.uid) throw new Error('Tài khoản đã thay đổi. Vui lòng đăng nhập lại.');
    const nextGender = normalizeTeacherGender(
      partial.gender !== undefined ? partial.gender : teacherProfile.gender
    );
    const nextHonorific = resolveTeacherTitle(nextGender);
    const updated: TeacherProfile = {
      ...teacherProfile,
      ...partial,
      gender: nextGender,
      honorific: nextHonorific,
      updatedAt: new Date().toISOString()
    };
    await saveUserProfileLocalFirst(updated);
    if(auth.currentUser?.uid===user.uid)setTeacherProfile(updated);
  };

  useEffect(() => {
    if (!user?.uid) return;
    const uid = user.uid;
    const resume = () => { void flushPersonalCloudWrites(uid); };
    const timer = window.setInterval(resume, 60_000);
    window.addEventListener('online',resume);
    resume();
    return () => { window.clearInterval(timer); window.removeEventListener('online',resume); };
  },[user?.uid]);

  const presentationPreferences=guestOwner&&!user?guestPresentation:normalizePresentation(teacherProfile);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const prefs = presentationPreferences;
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const isDark = prefs.themeMode === 'dark' || (prefs.themeMode === 'system' && media.matches);
      root.classList.toggle('dark',isDark);
      root.style.colorScheme=isDark?'dark':'light';
    };
    applyTheme();
    root.style.setProperty('--font-system',fontCssFamily(prefs.systemFont));
    root.style.setProperty('--font-exam',fontCssFamily(prefs.examFont));
    root.style.setProperty('--font-size-system',`${prefs.systemFontSize}px`);
    root.style.setProperty('--font-size-exam',`${prefs.examFontSize}pt`);
    root.style.setProperty('--ui-scale',String(prefs.systemFontSize/14));
    root.style.setProperty('--ui-root-size','16px');
    document.body.style.removeProperty('font-family');
    document.body.style.removeProperty('font-size');
    media.addEventListener('change',applyTheme);
    return () => media.removeEventListener('change',applyTheme);
  }, [presentationPreferences.themeMode,presentationPreferences.systemFont,presentationPreferences.systemFontSize,presentationPreferences.examFont,presentationPreferences.examFontSize]);

  const isGoogleAuthenticated = Boolean(user);
  const isAuthenticated = isGoogleAuthenticated;
  const needsGeminiConnect = Boolean(
    isGoogleAuthenticated &&
      isProfileLoaded &&
      !needsOnboarding &&
      !geminiKeyStatus.loading &&
      !geminiKeyStatus.connected &&
      !teacherProfile?.hasCompletedGeminiConnect
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        teacherProfile,
        loading,
        isProfileLoaded,
        isAuthenticated,
        isGoogleAuthenticated,
        isGuest: !user && Boolean(guestOwner), guestOwner: user ? null : guestOwner, confirmGuest,
        presentationPreferences, updateGuestPresentation,
        needsOnboarding,
        needsGeminiConnect,
        geminiKeyStatus,
        refreshGeminiKeyStatus,
        setNeedsOnboarding,
        saveOnboardingStep,
        completeOnboarding,
        signInGoogle,
        signInGoogleRedirectFlow,
        signOutUser,
        updateProfile,
        updateTeacherProfile: updateProfile,
        getIdToken
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
