import React, { useState, useEffect, useRef, useMemo } from 'react';
import { initialStudents, initialClasses, initialUsers, initialSchoolYears, initialSchoolActivities, Student, SchoolClass, Grades, UserAccount, SchoolYear, AppSettings, defaultSettings, getUserTeacherType, SchoolActivityNews } from './data';
import TeacherView from './components/TeacherView';
import ParentView from './components/ParentView';
import AdminView from './components/AdminView';
import Login from './components/Login';
import Portal from './components/Portal';
import SchoolLogo from './components/SchoolLogo';
import { GraduationCap, Calendar, Users, UserCircle, Shield, Loader2, LogOut, ArrowLeft, KeyRound, Bell, ChevronDown, Globe } from 'lucide-react';
import ChangePasswordModal from './components/ChangePasswordModal';
import LanguageSwitcher from './components/LanguageSwitcher';
import { useLanguage } from './contexts/LanguageContext';
import { v4 as uuidv4 } from 'uuid';
import { db } from './lib/firebase';
import { defaultDb } from './lib/firebase_default';
import { collection, onSnapshot, doc, setDoc, deleteDoc, updateDoc, writeBatch, getDocs } from 'firebase/firestore';

export default function App() {
  const { language, setLanguage, t } = useLanguage();
  const [appMode, setAppMode] = useState<'portal' | 'edu_manager' | 'tkb'>('portal');
  const [isChangePasswordModalOpen, setIsChangePasswordModalOpen] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [role, setRole] = useState<'admin' | 'teacher' | 'subject_teacher' | 'parent' | 'staff' | 'media'>('admin');
  const [loggedInUserId, setLoggedInUserId] = useState<string>('');
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [schoolYears, setSchoolYears] = useState<SchoolYear[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [activities, setActivities] = useState<SchoolActivityNews[]>(initialSchoolActivities);
  const [loading, setLoading] = useState(true);
  
  // For parent view simulation, select the first student by default
  const [parentStudentId, setParentStudentId] = useState('');
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const cached = localStorage.getItem('edumanage_app_settings');
      if (cached) {
        return { ...defaultSettings, ...JSON.parse(cached) };
      }
    } catch (e) {}
    return defaultSettings;
  });
  const [selectedYearId, setSelectedYearId] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [isUserMenuOpen, setIsUserMenuOpen] = useState<boolean>(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleYearChange = (newYearId: string) => {
    setSelectedYearId(newYearId);
    const classesInNewYear = classes.filter(c => !c.isDeleted && (!newYearId || c.schoolYearId === newYearId));
    if (classesInNewYear.length > 0) {
      const classWithStudents = classesInNewYear.find(c => students.some(s => s.classId === c.id)) || classesInNewYear[0];
      setSelectedClassId(classWithStudents.id);
    }
  };

  useEffect(() => {
    if (schoolYears.length > 0 && !selectedYearId) {
      // Prefer year that has classes with active students, or first available year
      const yearWithStudents = schoolYears.find(y => 
        classes.some(c => !c.isDeleted && c.schoolYearId === y.id && students.some(s => s.classId === c.id))
      );
      const initialYear = yearWithStudents ? yearWithStudents.id : schoolYears[0].id;
      setSelectedYearId(initialYear);

      const matchingClasses = classes.filter(c => !c.isDeleted && (!initialYear || c.schoolYearId === initialYear));
      const classWithStudents = matchingClasses.find(c => students.some(s => s.classId === c.id)) || matchingClasses[0];
      if (classWithStudents) {
        setSelectedClassId(classWithStudents.id);
      }
    }
  }, [schoolYears, classes, students, selectedYearId]);

  useEffect(() => {
    if (classes.length > 0 && (!selectedClassId || !classes.some(c => c.id === selectedClassId && !c.isDeleted))) {
      const matchingClasses = classes.filter(c => !c.isDeleted && (!selectedYearId || c.schoolYearId === selectedYearId));
      const classWithStudents = matchingClasses.find(c => students.some(s => s.classId === c.id)) || matchingClasses[0] || classes.find(c => !c.isDeleted);
      if (classWithStudents) {
        setSelectedClassId(classWithStudents.id);
      }
    }
  }, [classes, students, selectedYearId, selectedClassId]);

  useEffect(() => {
    const studentsRef = collection(db, 'students');
    const classesRef = collection(db, 'classes');
    const usersRef = collection(db, 'users');
    const schoolYearsRef = collection(db, 'schoolYears');
    const settingsRef = doc(db, 'settings', 'general');
    
    let studentsLoaded = false;
    let classesLoaded = false;
    let usersLoaded = false;
    let schoolYearsLoaded = false;
    let settingsLoaded = false;
    
    const checkLoading = () => {
      if (studentsLoaded && classesLoaded && usersLoaded && schoolYearsLoaded && settingsLoaded) {
        setLoading(false);
      }
    };

    const unsubscribeStudents = onSnapshot(studentsRef, async (snapshot) => {
      if (snapshot.empty) {
        setStudents([]);
        studentsLoaded = true;
        checkLoading();
      } else {
        const loadedStudents = snapshot.docs.map(doc => {
          const data = doc.data();
          return {
            nationality: 'Việt Nam',
            religion: 'Không',
            pob: '',
            currentAddress: '',
            phone: data.phone || data.parentPhone || '',
            citizenId: '',
            ...data,
            id: doc.id
          } as Student;
        });
        // Sort by STT to maintain order
        loadedStudents.sort((a, b) => a.stt - b.stt);
        setStudents(loadedStudents);
        setParentStudentId(prev => {
          if (prev && loadedStudents.some(s => s.id === prev)) {
            return prev; // Giữ nguyên học sinh mà phụ huynh đang xem khi Firestore đồng bộ
          }
          try {
            const rawSession = sessionStorage.getItem('edumanage_session') || 
              (localStorage.getItem('edumanage_remember_me') === 'true' ? localStorage.getItem('edumanage_auto_session') : null);
            if (rawSession) {
              const parsed = JSON.parse(rawSession);
              if (parsed.studentId && loadedStudents.some(s => s.id === parsed.studentId)) {
                return parsed.studentId;
              }
            }
          } catch (e) {}
          return loadedStudents[0]?.id || '';
        });
        studentsLoaded = true;
        checkLoading();
      }
    }, (error) => {
      console.error("Error fetching students:", error);
      studentsLoaded = true;
      checkLoading();
    });

    const unsubscribeClasses = onSnapshot(classesRef, async (snapshot) => {
      if (snapshot.empty) {
        setClasses([]);
        classesLoaded = true;
        checkLoading();
      } else {
        const loadedClasses = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as SchoolClass));
        setClasses(loadedClasses);
        classesLoaded = true;
        checkLoading();
      }
    }, (error) => {
      console.error("Error fetching classes:", error);
      classesLoaded = true;
      checkLoading();
    });

    const unsubscribeUsers = onSnapshot(usersRef, async (snapshot) => {
      if (snapshot.empty) {
        try {
          const batch = writeBatch(db);
          initialUsers.forEach(u => {
            const docRef = doc(usersRef, u.id);
            batch.set(docRef, u);
          });
          await batch.commit();
        } catch (error) {
          console.error("Error creating initial users:", error);
        }
        setUsers([]);
        usersLoaded = true;
        checkLoading();
      } else {
        const loadedUsers = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as UserAccount));
        setUsers(loadedUsers);
        usersLoaded = true;
        checkLoading();
      }
    }, (error) => {
      console.error("Error fetching users:", error);
      usersLoaded = true;
      checkLoading();
    });

    
    const unsubscribeSchoolYears = onSnapshot(schoolYearsRef, async (snapshot) => {
      if (snapshot.empty) {
        setSchoolYears([]);
        schoolYearsLoaded = true;
        checkLoading();
      } else {
        const loadedYears = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as SchoolYear));
        setSchoolYears(loadedYears);
        schoolYearsLoaded = true;
        checkLoading();
      }
    }, (error) => {
      console.error("Error fetching schoolYears:", error);
      schoolYearsLoaded = true;
      checkLoading();
    });



    const unsubscribeSettings = onSnapshot(settingsRef, async (snapshot) => {
      if (snapshot.exists()) {
        const remoteData = snapshot.data() as AppSettings;
        setSettings(prev => {
          const merged = { ...prev, ...remoteData };
          try {
            localStorage.setItem('edumanage_app_settings', JSON.stringify(merged));
          } catch (e) {}
          return merged;
        });
      } else {
        // Document does not exist yet in this database
        // Save current cached settings instead of empty defaultSettings
        try {
          const cached = localStorage.getItem('edumanage_app_settings');
          const toSave = cached ? { ...defaultSettings, ...JSON.parse(cached) } : defaultSettings;
          await setDoc(settingsRef, toSave, { merge: true });
        } catch (error) {
          console.error("Error creating initial settings:", error);
        }
      }
      settingsLoaded = true;
      checkLoading();
    }, (error) => {
      console.error("Error fetching settings:", error);
      settingsLoaded = true;
      checkLoading();
    });

    const activitiesRef = collection(db, 'school_activities');
    const unsubscribeActivities = onSnapshot(activitiesRef, async (snapshot) => {
      if (snapshot.empty) {
        try {
          const batch = writeBatch(db);
          initialSchoolActivities.forEach(act => {
            const docRef = doc(activitiesRef, act.id);
            batch.set(docRef, act);
          });
          await batch.commit();
        } catch (error) {
          console.error("Error seeding initial school activities:", error);
        }
        setActivities(initialSchoolActivities);
      } else {
        const loadedActivities = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as SchoolActivityNews));
        loadedActivities.sort((a, b) => new Date(b.date || b.createdAt || 0).getTime() - new Date(a.date || a.createdAt || 0).getTime());
        setActivities(loadedActivities);
      }
    }, (error) => {
      console.warn("Activities sync warning, using local activities:", error);
      setActivities(initialSchoolActivities);
    });

    return () => {
      unsubscribeSchoolYears();
      unsubscribeStudents();
      unsubscribeClasses();
      unsubscribeUsers();
      unsubscribeSettings();
      unsubscribeActivities();
    };
  }, []);


  // Tự động đồng bộ Favicon, iOS Touch Icon và Android PWA Manifest theo Icon Tiêu đề (settings.pageIcon)
  useEffect(() => {
    const title = settings.pageTitle || 'Trường Phổ Thông Duy Tân';
    const defaultEmblemSvg = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="%23ffffff" stroke="%230284c7" stroke-width="3"/><circle cx="50" cy="50" r="44" fill="%23f0fdfa" stroke="%230d9488" stroke-width="1.5"/><circle cx="50" cy="50" r="33" fill="%230d9488"/><path d="M32 58C38 54 46 54 50 58C54 54 62 54 68 58V40C62 36 54 36 50 40C46 36 38 36 32 40V58Z" fill="%23ffffff"/><path d="M50 34V58" stroke="%230f766e" stroke-width="2" stroke-linecap="round"/><path d="M50 24C48 27 46 29 48 32C49 33 51 33 52 32C54 29 52 27 50 24Z" fill="%23f59e0b"/></svg>`;
    const iconUrl = settings.pageIcon || settings.portalLogo || settings.loginLogo || defaultEmblemSvg;
    const shortName = settings.appName || 'Trường Duy Tân';

    document.title = title;

    const iconType = iconUrl.startsWith('data:image/svg+xml') || iconUrl.endsWith('.svg')
      ? 'image/svg+xml'
      : iconUrl.startsWith('data:image/jpeg') || iconUrl.endsWith('.jpg') || iconUrl.endsWith('.jpeg')
      ? 'image/jpeg'
      : 'image/png';

    // 1. Cập nhật Favicon trình duyệt
    let linkFavicon = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
    if (!linkFavicon) {
      linkFavicon = document.createElement('link');
      linkFavicon.rel = 'icon';
      document.head.appendChild(linkFavicon);
    }
    linkFavicon.href = iconUrl;
    linkFavicon.type = iconType;

    // 2. Cập nhật iOS Apple Touch Icon cho Shortcut iPhone / iPad
    let linkAppleIcon = document.querySelector("link[rel='apple-touch-icon']") as HTMLLinkElement;
    if (!linkAppleIcon) {
      linkAppleIcon = document.createElement('link');
      linkAppleIcon.rel = 'apple-touch-icon';
      document.head.appendChild(linkAppleIcon);
    }
    linkAppleIcon.href = iconUrl;

    let linkApplePrecomposed = document.querySelector("link[rel='apple-touch-icon-precomposed']") as HTMLLinkElement;
    if (!linkApplePrecomposed) {
      linkApplePrecomposed = document.createElement('link');
      linkApplePrecomposed.rel = 'apple-touch-icon-precomposed';
      document.head.appendChild(linkApplePrecomposed);
    }
    linkApplePrecomposed.href = iconUrl;

    let metaAppleTitle = document.querySelector("meta[name='apple-mobile-web-app-title']") as HTMLMetaElement;
    if (!metaAppleTitle) {
      metaAppleTitle = document.createElement('meta');
      metaAppleTitle.name = 'apple-mobile-web-app-title';
      document.head.appendChild(metaAppleTitle);
    }
    metaAppleTitle.content = shortName;

    // 3. Tự động tạo Web App Manifest cho Android PWA Shortcut
    const manifestData = {
      id: '/',
      name: title,
      short_name: shortName,
      description: 'Hệ thống sổ chủ nhiệm & thời khóa biểu số Trường Phổ Thông Duy Tân',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#0f766e',
      icons: [
        {
          src: iconUrl,
          sizes: '192x192',
          type: iconType,
          purpose: 'any'
        },
        {
          src: iconUrl,
          sizes: '512x512',
          type: iconType,
          purpose: 'any'
        }
      ]
    };

    const manifestBlob = new Blob([JSON.stringify(manifestData)], { type: 'application/json' });
    const manifestURL = URL.createObjectURL(manifestBlob);

    let linkManifest = document.querySelector("link[rel='manifest']") as HTMLLinkElement;
    if (!linkManifest) {
      linkManifest = document.createElement('link');
      linkManifest.rel = 'manifest';
      document.head.appendChild(linkManifest);
    }
    linkManifest.href = manifestURL;

    return () => {
      URL.revokeObjectURL(manifestURL);
    };
  }, [settings.pageTitle, settings.pageIcon, settings.portalLogo, settings.loginLogo, settings.appName]);

  const handleUpdateSettings = async (newSettings: AppSettings) => {
    setSettings(newSettings);
    try {
      localStorage.setItem('edumanage_app_settings', JSON.stringify(newSettings));
    } catch (e) {}

    try {
      const settingsRef = doc(db, 'settings', 'general');
      await setDoc(settingsRef, newSettings, { merge: true });
    } catch (e) {
      console.error("Error saving settings to active db:", e);
    }
    try {
      await setDoc(doc(defaultDb, 'settings', 'general'), newSettings, { merge: true });
    } catch (e) {
      console.warn("Cross-syncing settings to defaultDb:", e);
    }
  };

  const handleAddComment = async (studentId: string, text: string) => {
    const student = students.find(s => s.id === studentId);
    if (!student) return;
    
    const newComment = {
      id: uuidv4(),
      teacherId: 'teacher-1',
      text,
      date: new Date().toISOString()
    };
    
    const docRef = doc(db, 'students', studentId);
    await updateDoc(docRef, {
      comments: [...student.comments, newComment]
    });
  };

  const handleSendNotification = async (studentId: string, title: string, message: string) => {
    const student = students.find(s => s.id === studentId);
    if (!student) return;

    const newNotification = {
      id: uuidv4(),
      title,
      message,
      date: new Date().toISOString(),
      isRead: false
    };

    const docRef = doc(db, 'students', studentId);
    await updateDoc(docRef, {
      notifications: [newNotification, ...student.notifications]
    });
  };

  const handleAddMultipleStudents = async (newStudents: Student[]) => {
    const CHUNK_SIZE = 400;
    
    for (let i = 0; i < newStudents.length; i += CHUNK_SIZE) {
      const chunk = newStudents.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      
      chunk.forEach(student => {
        const docRef = doc(db, 'students', student.id);
        batch.set(docRef, student);
      });
      
      await batch.commit();
    }
  };

  const handleAddStudent = async (student: Student) => {
    const docRef = doc(db, 'students', student.id);
    await setDoc(docRef, student);
  };

  const handleEditStudent = async (student: Student) => {
    const docRef = doc(db, 'students', student.id);
    await setDoc(docRef, student, { merge: true });
  };

  const handleDeleteStudent = async (studentId: string) => {
    const docRef = doc(db, 'students', studentId);
    await deleteDoc(docRef);
  };

  const handleUpdateGrade = async (studentId: string, field: string, newValue: string | number | any) => {
    const numValue = typeof newValue === 'string' && newValue.trim() !== '' && !isNaN(Number(newValue)) ? Number(newValue) : newValue;
    const docRef = doc(db, 'students', studentId);
    
    const isTopLevelField = ['academicPerformance', 'conduct', 'cp', 'kp', 'award', 'term1IsExcellent', 'term2IsExcellent', 'yearIsExcellent', 'term1RankOverride', 'term2RankOverride', 'yearRankOverride'].includes(field);
    const updatePath = isTopLevelField ? field : (field.startsWith('weeklyData.') || field.startsWith('monthlyData.') || field.startsWith('term1Grades.') || field.startsWith('term2Grades.')  || field.startsWith('term1Details.') || field.startsWith('term2Details.')) ? field : `grades.${field}`;
    
    await updateDoc(docRef, {
      [updatePath]: numValue
    });
  };

  const handleUpdateMultipleGrades = async (updates: { studentId: string, field: string, newValue: string | number | any }[]) => {
    // Firestore batch limit is 500 operations
    const CHUNK_SIZE = 400;
    
    for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
      const chunk = updates.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      
      chunk.forEach(update => {
        const numValue = typeof update.newValue === 'string' && update.newValue.trim() !== '' && !isNaN(Number(update.newValue)) ? Number(update.newValue) : update.newValue;
        const docRef = doc(db, 'students', update.studentId);
        
        const isTopLevelField = ['academicPerformance', 'conduct', 'cp', 'kp', 'award', 'term1IsExcellent', 'term2IsExcellent', 'yearIsExcellent', 'term1RankOverride', 'term2RankOverride', 'yearRankOverride'].includes(update.field);
        const updatePath = isTopLevelField ? update.field : (update.field.startsWith('weeklyData.') || update.field.startsWith('monthlyData.') || update.field.startsWith('term1Grades.') || update.field.startsWith('term2Grades.') || update.field.startsWith('yearGrades.')  || update.field.startsWith('term1Details.') || update.field.startsWith('term2Details.')) ? update.field : `grades.${update.field}`;
        
        batch.update(docRef, {
          [updatePath]: numValue
        });
      });
      
      await batch.commit();
    }
  };

  const handleAddActivity = async (activity: Omit<SchoolActivityNews, 'id'>) => {
    const newId = `act-${Date.now()}`;
    const newActivity: SchoolActivityNews = {
      ...activity,
      id: newId,
      createdAt: new Date().toISOString()
    };
    try {
      const docRef = doc(db, 'school_activities', newId);
      await setDoc(docRef, newActivity);
    } catch (e) {
      console.error("Error adding activity to Firestore:", e);
      setActivities(prev => [newActivity, ...prev]);
    }
  };

  const handleUpdateActivity = async (id: string, updates: Partial<SchoolActivityNews>) => {
    try {
      const docRef = doc(db, 'school_activities', id);
      await updateDoc(docRef, updates);
    } catch (e) {
      console.error("Error updating activity in Firestore:", e);
      setActivities(prev => prev.map(a => a.id === id ? { ...a, ...updates } : a));
    }
  };

  const handleDeleteActivity = async (id: string) => {
    try {
      const docRef = doc(db, 'school_activities', id);
      await deleteDoc(docRef);
    } catch (e) {
      console.error("Error deleting activity in Firestore:", e);
      setActivities(prev => prev.filter(a => a.id !== id));
    }
  };

  const handleLogin = (selectedRole: 'admin' | 'teacher' | 'subject_teacher' | 'staff' | 'media' | 'parent', studentId?: string, userId?: string) => {
    setRole(selectedRole as any);
    if (studentId) {
      setParentStudentId(studentId);
    }
    if (userId) {
      setLoggedInUserId(userId);
    }
    setIsAuthenticated(true);
    setAppMode('edu_manager');

    try {
      const sessionData = JSON.stringify({
        role: selectedRole,
        studentId: studentId || '',
        userId: userId || ''
      });
      sessionStorage.setItem('edumanage_session', sessionData);
      if (localStorage.getItem('edumanage_remember_me') === 'true') {
        localStorage.setItem('edumanage_auto_session', sessionData);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleLogout = () => {
    setIsAuthenticated(false);
    setRole('admin');
    setParentStudentId('');
    setLoggedInUserId('');
    try {
      sessionStorage.removeItem('edumanage_session');
      localStorage.removeItem('edumanage_auto_session');
    } catch (e) {
      console.error(e);
    }
  };

  // Restore authenticated session on reload
  useEffect(() => {
    if (!loading && !isAuthenticated) {
      try {
        const rawSession = sessionStorage.getItem('edumanage_session') || 
          (localStorage.getItem('edumanage_remember_me') === 'true' ? localStorage.getItem('edumanage_auto_session') : null);
        if (rawSession) {
          const session = JSON.parse(rawSession);
          if (session.userId && users.some(u => u.id === session.userId)) {
            setRole(session.role);
            setLoggedInUserId(session.userId);
            if (session.studentId) setParentStudentId(session.studentId);
            setIsAuthenticated(true);
            setAppMode('edu_manager');
          } else if (session.role === 'parent' && session.studentId && students.some(s => s.id === session.studentId)) {
            setRole('parent');
            setParentStudentId(session.studentId);
            setIsAuthenticated(true);
            setAppMode('edu_manager');
          }
        }
      } catch (e) {
        console.error('Error restoring session:', e);
      }
    }
  }, [loading, users, students, isAuthenticated]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center">
        <Loader2 className="w-10 h-10 text-indigo-600 animate-spin mb-4" />
        <h2 className="text-xl font-bold font-display text-slate-800">Đang tải dữ liệu...</h2>
      </div>
    );
  }

  if (appMode === 'portal' && !settings?.disablePortal) {
    return <Portal onSelectEduManager={() => setAppMode('edu_manager')} settings={settings} />;
  }

  if (appMode === 'tkb') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col relative">
        <div className="bg-white border-b border-slate-200 p-4 flex items-center shadow-sm z-10">
          {!settings?.disablePortal && (
          <button 
            onClick={() => setAppMode('portal')}
            className="flex items-center gap-2 px-4 py-2 bg-slate-100 rounded-lg hover:bg-slate-200 text-slate-700 font-medium transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
            <span>Về Portal</span>
          </button>
          )}
          <h1 className="text-xl font-bold font-display text-slate-800 ml-6">Hệ thống Thời Khoá Biểu</h1>
        </div>
        <div className="flex-1 w-full bg-slate-100">
          {/* 
            ↓↓↓ BẠN DÁN LINK TKB CỦA BẠN VÀO THUỘC TÍNH src Ở BÊN DƯỚI NHÉ ↓↓↓ 
            Ví dụ: src="https://tkb.truongcuaban.edu.vn" 
          */}
          <iframe 
            src="https://example.com" 
            className="w-full h-full border-0"
            title="TKB System"
          />
          {/* ↑↑↑ DÁN LINK VÀO ĐOẠN TRÊN ↑↑↑ */}
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login classes={classes} students={students} users={users} onLogin={handleLogin} onBack={() => setAppMode('portal')} settings={settings} />;
  }

  const handleSelectParentStudent = (studentId: string) => {
    setParentStudentId(studentId);
    try {
      const rawSession = sessionStorage.getItem('edumanage_session') || localStorage.getItem('edumanage_auto_session');
      const parsed = rawSession ? JSON.parse(rawSession) : { role: 'parent' };
      const updated = { ...parsed, role: 'parent', studentId };
      sessionStorage.setItem('edumanage_session', JSON.stringify(updated));
      localStorage.setItem('edumanage_auto_session', JSON.stringify(updated));
    } catch (e) {
      console.error('Error updating parent student session:', e);
    }
  };

  // Active user info
  const currentUser = users.find(u => u.id === loggedInUserId);
  const currentUserDisplayName = currentUser?.fullName || (
    role === 'admin' ? t('roleAdmin') :
    role === 'teacher' ? t('roleTeacher') :
    role === 'staff' ? t('roleStaff') :
    role === 'media' ? t('roleMedia') : t('roleParent')
  );
  const currentUserInitial = currentUserDisplayName.charAt(0).toUpperCase() || 'T';

  // Active class info
  const activeClasses = classes.filter(c => !c.isDeleted);
  const activeParentStudent = students.find(s => s.id === parentStudentId) || students[0];
  const currentClass = role === 'parent'
    ? (activeClasses.find(c => c.id === activeParentStudent?.classId) || activeClasses[0])
    : (activeClasses.find(c => c.id === selectedClassId) || activeClasses[0]);

  return (
    <div className="min-h-screen bg-[#f0fdfa]/30 flex flex-col font-sans text-slate-900 overflow-hidden">
      {/* Top Navigation styled to match Hình 1.jpg - Streamlined for Mobile & Desktop */}
      <header className="bg-white border-b border-teal-100 h-14 sm:h-16 flex items-center justify-between px-3 sm:px-6 z-30 shrink-0 shadow-2xs">
        {/* Left: School Logo & Title & DuyTan Student360 & Year Selector */}
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 flex-1 mr-2">
          <SchoolLogo src={settings?.portalLogo || settings?.loginLogo} className="w-8 h-8 sm:w-10 sm:h-10 shrink-0 object-contain" />
          <div className="flex flex-col min-w-0 justify-center">
            <h1 className="text-[11px] sm:text-xs md:text-sm font-black tracking-wider text-[#0054a6] uppercase font-display truncate max-w-[140px] sm:max-w-xs md:max-w-none">
              {settings?.appName || t('appName')}
            </h1>
            <div className="mt-0.5">
              <span className="text-xs sm:text-sm md:text-base font-extrabold text-[#b91c1c] tracking-tight whitespace-nowrap">
                {t('appSubtitle')}
              </span>
            </div>
          </div>
        </div>

        {/* Center: Tên lớp & GVCN (Desktop Only) */}
        {currentClass && (
          <div className="hidden lg:flex items-center gap-3 bg-[#f0fdfa] border border-[#5eead4] px-4 py-1.5 rounded-2xl shadow-2xs shrink-0 mx-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-500">{t('class')}:</span>
              <span className="text-sm font-extrabold text-teal-800 bg-[#ccfbf1] px-2 py-0.5 rounded-lg">
                {currentClass.name}
              </span>
            </div>
            <span className="text-teal-300">•</span>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-500">{t('homeroomTeacher')}:</span>
              <span className="text-sm font-bold text-slate-800">
                {currentClass.homeroomTeacher || t('unassigned')}
              </span>
            </div>
          </div>
        )}

        {/* Right: Language Switcher & User Profile Dropdown */}
        <div className="flex items-center gap-2 sm:gap-3.5 shrink-0">
          {/* Language Switcher */}
          <LanguageSwitcher />

          {/* User Menu Button */}
          <div className="relative shrink-0" ref={userMenuRef}>
            <button
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
              className="flex items-center gap-1.5 sm:gap-2.5 p-1 sm:p-1.5 rounded-2xl hover:bg-[#f0fdfa] transition-all border border-transparent hover:border-teal-200"
            >
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-[#0d9488] text-white font-bold flex items-center justify-center text-xs sm:text-sm shadow-xs shadow-teal-600/30 shrink-0">
                {currentUserInitial}
              </div>
              <div className="text-left hidden sm:block">
                <div className="text-xs sm:text-sm font-bold text-slate-800 leading-tight">
                  {currentUserDisplayName}
                </div>
                <div className="text-[11px] text-slate-500 font-medium leading-tight">
                  {role === 'admin' && t('roleAdmin')}
                  {role === 'teacher' && t('roleTeacher')}
                  {role === 'staff' && t('roleStaff')}
                  {role === 'media' && t('roleMedia')}
                  {role === 'parent' && t('roleParent')}
                </div>
              </div>
              <ChevronDown className={`w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 transition-transform ${isUserMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* Dropdown Menu */}
            {isUserMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 sm:w-56 bg-white rounded-2xl shadow-xl border border-teal-100 py-2 z-50 animate-in fade-in slide-in-from-top-2">
                <div className="px-4 py-2 border-b border-slate-100 sm:hidden">
                  <div className="text-sm font-bold text-slate-800">{currentUserDisplayName}</div>
                  <div className="text-xs text-slate-500">
                    {role === 'admin' ? t('roleAdmin') : role === 'teacher' ? t('roleTeacher') : role === 'staff' ? t('roleStaff') : role === 'media' ? t('roleMedia') : t('roleParent')}
                  </div>
                </div>

                <button
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    setIsChangePasswordModalOpen(true);
                  }}
                  className="w-full text-left px-4 py-2.5 text-xs sm:text-sm text-slate-700 hover:bg-[#f0fdfa] hover:text-teal-700 flex items-center gap-2.5 transition-colors font-medium"
                >
                  <KeyRound className="w-4 h-4 text-teal-600" />
                  <span>{t('changePassword')}</span>
                </button>

                {!settings?.disablePortal && (
                  <button
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      handleLogout();
                      setAppMode('portal');
                    }}
                    className="w-full text-left px-4 py-2.5 text-xs sm:text-sm text-slate-700 hover:bg-[#f0fdfa] hover:text-teal-700 flex items-center gap-2.5 transition-colors font-medium"
                  >
                    <ArrowLeft className="w-4 h-4 text-teal-600" />
                    <span>{t('backToPortal')}</span>
                  </button>
                )}

                <div className="border-t border-slate-100 my-1"></div>

                <button
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    handleLogout();
                  }}
                  className="w-full text-left px-4 py-2.5 text-xs sm:text-sm text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 transition-colors font-medium"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{t('logout')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 relative">
        {isChangePasswordModalOpen && (
          <ChangePasswordModal 
            onClose={() => setIsChangePasswordModalOpen(false)}
            userRole={role as any}
            currentUser={users.find(u => u.id === loggedInUserId)}
            currentStudent={students.find(s => s.id === parentStudentId)}
          />
        )}
        {role === "admin" || role === "teacher" || role === "staff" || role === "media" ? (
          <TeacherView 
            role={role}
            users={users}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            students={students}
            classes={classes}
            user={users.find(u => u.id === loggedInUserId)}
            schoolYears={schoolYears}
            selectedYearId={selectedYearId}
            onYearChange={setSelectedYearId}
            selectedClassId={selectedClassId}
            onClassChange={setSelectedClassId}
            onAddComment={handleAddComment}
            onSendNotification={handleSendNotification}
            onAddStudent={handleAddStudent}
            onAddMultipleStudents={handleAddMultipleStudents}
            onEditStudent={handleEditStudent}
            onDeleteStudent={handleDeleteStudent}
            onUpdateGrade={handleUpdateGrade}
            onUpdateMultipleGrades={handleUpdateMultipleGrades}
            activities={activities}
            onAddActivity={handleAddActivity}
            onUpdateActivity={handleUpdateActivity}
            onDeleteActivity={handleDeleteActivity}
          />
        ) : (
          <ParentView 
            student={students.find(s => s.id === parentStudentId) || students[0]} 
            allStudents={students} 
            classes={classes} 
            schoolYears={schoolYears} 
            onEditStudent={handleEditStudent}
            onSelectStudent={handleSelectParentStudent}
            activities={activities}
            holidays={settings.attendanceHolidays || []}
          />
        )}
      </main>
    </div>
  );
}
