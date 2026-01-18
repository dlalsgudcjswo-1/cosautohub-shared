import React, { useState } from 'react';
import { motion } from 'motion/react';

interface SignupScreenProps {
  onSignup: (email: string, password: string, name?: string) => Promise<void> | void;
  onGoToLogin: () => void;
}

export function SignupScreen({ onSignup, onGoToLogin }: SignupScreenProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignup = async () => {
    setError(null);
    const e = email.trim();
    if (!e) {
      setError('이메일을 입력해 주세요.');
      return;
    }
    if (!password || password.length < 6) {
      setError('비밀번호는 6자 이상이어야 합니다.');
      return;
    }
    if (password !== password2) {
      setError('비밀번호가 일치하지 않습니다.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSignup(e, password, name.trim() || undefined);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-white flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-[440px] flex flex-col">
        <div className="mb-10 text-center">
          <h1 className="text-2xl md:text-3xl font-bold text-[#1a1c1e] mb-3 leading-tight tracking-tight">
            Beauty Next 회원가입
          </h1>
          <p className="text-[#475467] text-base md:text-lg">
            1분만에 계정을 만들고 대시보드를 시작하세요.
          </p>
        </div>

        <div className="space-y-4 mb-4">
          <div className="relative group">
            <div className="absolute top-3 left-4 text-xs font-bold text-slate-500 pointer-events-none group-focus-within:text-[#0056b3] transition-colors">
              이름(선택)
            </div>
            <input
              type="text"
              placeholder="김뷰티"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-16 pt-6 pb-2 px-4 rounded-[16px] bg-[#f8f9fa] border border-[#e0e3e7] text-[#1a1c1e] font-medium outline-none focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 focus:bg-white transition-all placeholder:text-slate-300"
            />
          </div>

          <div className="relative group">
            <div className="absolute top-3 left-4 text-xs font-bold text-slate-500 pointer-events-none group-focus-within:text-[#0056b3] transition-colors">
              이메일
            </div>
            <input
              type="email"
              placeholder="example@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-16 pt-6 pb-2 px-4 rounded-[16px] bg-[#f8f9fa] border border-[#e0e3e7] text-[#1a1c1e] font-medium outline-none focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 focus:bg-white transition-all placeholder:text-slate-300"
            />
          </div>

          <div className="relative group">
            <div className="absolute top-3 left-4 text-xs font-bold text-slate-500 pointer-events-none group-focus-within:text-[#0056b3] transition-colors">
              비밀번호
            </div>
            <input
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-16 pt-6 pb-2 px-4 rounded-[16px] bg-[#f8f9fa] border border-[#e0e3e7] text-[#1a1c1e] font-medium outline-none focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 focus:bg-white transition-all placeholder:text-slate-300 tracking-widest"
            />
          </div>

          <div className="relative group">
            <div className="absolute top-3 left-4 text-xs font-bold text-slate-500 pointer-events-none group-focus-within:text-[#0056b3] transition-colors">
              비밀번호 확인
            </div>
            <input
              type="password"
              placeholder="••••••••"
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              className="w-full h-16 pt-6 pb-2 px-4 rounded-[16px] bg-[#f8f9fa] border border-[#e0e3e7] text-[#1a1c1e] font-medium outline-none focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 focus:bg-white transition-all placeholder:text-slate-300 tracking-widest"
            />
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-[12px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <motion.button
          whileHover={{ scale: 1.01 }}
          whileTap={{ scale: 0.98 }}
          onClick={handleSignup}
          disabled={isSubmitting}
          className="w-full h-[60px] rounded-[16px] bg-[#0056b3] text-white text-lg font-bold shadow-lg shadow-blue-200 hover:bg-[#004494] hover:shadow-xl transition-all mb-6 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isSubmitting ? '가입 중...' : '회원가입'}
        </motion.button>

        <div className="flex items-center justify-center gap-3 text-sm text-[#475467] font-medium">
          <span>이미 계정이 있나요?</span>
          <button onClick={onGoToLogin} className="text-[#0056b3] hover:underline">
            로그인
          </button>
        </div>
      </div>
    </div>
  );
}
