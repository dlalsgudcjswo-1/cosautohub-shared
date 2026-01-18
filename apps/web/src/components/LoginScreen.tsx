import React, { useState } from 'react';
import { Apple, Facebook, Chrome } from 'lucide-react'; // Chrome as Google placeholder
import { motion } from 'motion/react';

interface LoginScreenProps {
  onLogin: (email: string, password: string) => Promise<void> | void;
  onGoToSignup: () => void;
}

export function LoginScreen({ onLogin, onGoToSignup }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      await onLogin(email.trim(), password);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-white flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-[440px] flex flex-col">
        {/* Header Section */}
        <div className="mb-10 text-center">
          <h1 className="text-2xl md:text-3xl font-bold text-[#1a1c1e] mb-3 leading-tight tracking-tight">
            내 제품, 왜 반응이 없을까<br />궁금할 땐?
          </h1>
          <p className="text-[#475467] text-base md:text-lg">
            올인원 뷰티 마케팅 비서, Beauty Next
          </p>
        </div>

        {/* Form Section */}
        <div className="space-y-4 mb-4">
          {/* ID Input */}
          <div className="relative group">
            <div className="absolute top-3 left-4 text-xs font-bold text-slate-500 pointer-events-none group-focus-within:text-[#0056b3] transition-colors">
              아이디
            </div>
            <input
              type="text"
              placeholder="example@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-16 pt-6 pb-2 px-4 rounded-[16px] bg-[#f8f9fa] border border-[#e0e3e7] text-[#1a1c1e] font-medium outline-none focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 focus:bg-white transition-all placeholder:text-slate-300"
            />
          </div>

          {/* Password Input */}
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
        </div>

        {error && (
          <div className="mb-4 rounded-[12px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Login Button */}
        <motion.button
          whileHover={{ scale: 1.01 }}
          whileTap={{ scale: 0.98 }}
          onClick={handleLogin}
          disabled={isSubmitting}
          className="w-full h-[60px] rounded-[16px] bg-[#0056b3] text-white text-lg font-bold shadow-lg shadow-blue-200 hover:bg-[#004494] hover:shadow-xl transition-all mb-6 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isSubmitting ? '로그인 중...' : '로그인'}
        </motion.button>

        {/* Links */}
        <div className="flex items-center justify-center gap-4 text-sm text-[#475467] font-medium mb-10">
          <button onClick={onGoToSignup} className="hover:text-[#0056b3] transition-colors">회원가입</button>
          <div className="w-px h-3 bg-[#e0e3e7]" />
          <button className="hover:text-[#0056b3] transition-colors">ID/PW 찾기</button>
        </div>

        {/* Divider */}
        <div className="relative flex items-center justify-center mb-8">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full h-px bg-[#e0e3e7]" />
          </div>
          <span className="relative bg-white px-4 text-xs text-[#9ca3af] font-medium">
            또는
          </span>
        </div>

        {/* Social Login (UI only) */}
        <div className="flex items-center justify-center gap-4">
          {/* Kakao (Yellow) */}
          <SocialButton color="bg-[#FAE100] text-[#371D1E]" label="Kakao">
            <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
              <path d="M12 3c-4.97 0-9 3.185-9 7.115 0 2.557 1.707 4.8 4.27 6.054-.188.702-.682 2.545-.78 2.94-.122.49.178.483.376.351.279-.186 3.045-2.1 4.265-2.94a11.08 11.08 0 00.869.035c4.97 0 9-3.186 9-7.115C21 6.185 16.97 3 12 3z" />
            </svg>
          </SocialButton>

          {/* Naver (Green) */}
          <SocialButton color="bg-[#03C75A] text-white" label="Naver">
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
              <path d="M16.273 12.845L7.376 0H0v24h7.726V11.156L16.624 24H24V0h-7.727v12.845z" />
            </svg>
          </SocialButton>

          {/* Facebook (Blue) */}
          <SocialButton color="bg-[#1877F2] text-white" label="Facebook">
            <Facebook size={24} fill="currentColor" strokeWidth={0} />
          </SocialButton>

          {/* Apple (Black) */}
          <SocialButton color="bg-black text-white" label="Apple">
            <Apple size={24} fill="currentColor" />
          </SocialButton>

          {/* Google (White/Border) */}
          <SocialButton color="bg-white border border-[#e0e3e7] text-slate-800" label="Google">
            <Chrome size={24} />
          </SocialButton>
        </div>
      </div>
    </div>
  );
}

function SocialButton({ children, color, label }: { children: React.ReactNode; color: string; label: string }) {
  return (
    <motion.button
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.95 }}
      className={`w-12 h-12 rounded-full flex items-center justify-center shadow-sm hover:shadow-md transition-shadow ${color}`}
      aria-label={`${label} Login`}
    >
      {children}
    </motion.button>
  );
}
