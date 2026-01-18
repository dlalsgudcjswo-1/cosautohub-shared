import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  ChevronRight, ChevronLeft, Camera, Check, Sparkles, 
  Instagram, Globe, Youtube, Type, Store, X, ChevronDown, Link as LinkIcon 
} from 'lucide-react';

export type OnboardingData = {
  brandName: string;
  keywords: string[];
  category: string[];
  targetIssues: string[];
  targetAudience: string;
  snsLinks: { type: string; url: string }[];
  productName: string;
  productCategory: string;
  productIngredients: string;
  productFeatures: string;
  salesChannels: string[];
  referenceBrand: string;
  referenceBrandLink: string;
  goals: string[];
  customGoal: string;
};

interface OnboardingScreenProps {
  onComplete: (data: OnboardingData) => void;
}

const STEPS = [
  { id: 1, title: "브랜드 아이덴티티", subtitle: "사장님의 브랜드를 소개해 주세요." },
  { id: 2, title: "마케팅 정보 입력", subtitle: "운영 중인 채널과 제품을 등록해 주세요." },
  { id: 3, title: "롤모델 브랜드", subtitle: "닮고 싶은 브랜드나 경쟁사가 있나요?" },
  { id: 4, title: "목표 설정", subtitle: "Beauty Next로 무엇을 해결하고 싶으신가요?" },
];

// Data Options
const KEYWORDS = ["클린", "비건", "전문적", "글로시", "화려한", "키치", "하이틴", "자연주의", "미니멀", "럭셔리"];
const CATEGORIES = ["스킨케어", "색조", "헤어", "바디", "뷰티툴", "향수", "이너뷰티"];
const TARGET_ISSUES = ["트러블케어", "수분충전", "미백/톤업", "안티에이징", "각질관리", "피지조절", "민감성진정"];
const GOALS = [
  "상세페이지 이탈률 개선", 
  "구매 전환율 높이기", 
  "인스타그램 콘텐츠 소재 찾기",
  "경쟁사 마케팅 분석", 
  "신제품 컨셉 도출",
  "리뷰 기반 문제점 진단"
];

// SNS Options with Icons
const SNS_OPTIONS = [
  { value: 'Instagram', label: 'Instagram', icon: <Instagram size={18} /> },
  { value: 'Youtube', label: 'Youtube', icon: <Youtube size={18} /> },
  { value: 'Blog', label: 'Blog', icon: <Type size={18} /> }, // Using Type as generic text icon for Blog
  { value: 'Website', label: 'Website', icon: <Globe size={18} /> },
];

export function OnboardingScreen({ onComplete }: OnboardingScreenProps) {
  const [currentStep, setCurrentStep] = useState(1);
  const [formData, setFormData] = useState({
    brandName: '',
    keywords: [] as string[],
    category: [] as string[],
    targetIssues: [] as string[],
    targetAudience: '',
    snsLinks: [] as { type: string, url: string }[],
    productName: '',
    productCategory: '',
    productIngredients: '',
    productFeatures: '',
    salesChannels: [] as string[],
    referenceBrand: '',
    referenceBrandLink: '',
    goals: [] as string[],
    customGoal: '',
  });

  // Local state for dynamic inputs
  const [newSnsLink, setNewSnsLink] = useState('');
  const [selectedSnsType, setSelectedSnsType] = useState(SNS_OPTIONS[0]);
  const [isSnsDropdownOpen, setIsSnsDropdownOpen] = useState(false);
  const [newSalesChannel, setNewSalesChannel] = useState('');

  const handleNext = () => {
    if (currentStep < STEPS.length) {
      setCurrentStep(prev => prev + 1);
    } else {
      onComplete(formData);
    }
  };

  const handlePrev = () => {
    if (currentStep > 1) {
      setCurrentStep(prev => prev - 1);
    }
  };

  const toggleSelection = (field: keyof typeof formData, value: string, isMulti: boolean = true) => {
    setFormData(prev => {
      const current = prev[field] as string | string[];
      if (isMulti && Array.isArray(current)) {
        return {
          ...prev,
          [field]: current.includes(value) 
            ? current.filter(item => item !== value)
            : [...current, value]
        };
      } else {
        return { ...prev, [field]: value };
      }
    });
  };

  // SNS Handlers
  const addSnsLink = () => {
    if (newSnsLink.trim()) {
      setFormData(prev => ({
        ...prev,
        snsLinks: [...prev.snsLinks, { type: selectedSnsType.value, url: newSnsLink }]
      }));
      setNewSnsLink('');
    }
  };

  const removeSnsLink = (index: number) => {
    setFormData(prev => ({
        ...prev,
        snsLinks: prev.snsLinks.filter((_, i) => i !== index)
    }));
  };

  // Sales Channel Handlers
  const addSalesChannel = () => {
    if (newSalesChannel.trim()) {
      setFormData(prev => ({
        ...prev,
        salesChannels: [...prev.salesChannels, newSalesChannel]
      }));
      setNewSalesChannel('');
    }
  };

  const removeSalesChannel = (index: number) => {
    setFormData(prev => ({
        ...prev,
        salesChannels: prev.salesChannels.filter((_, i) => i !== index)
    }));
  };

  return (
    <div className="min-h-screen bg-[#f8f9fa] flex flex-col items-center justify-center p-6 font-sans">
      <div className="w-full max-w-3xl bg-white rounded-[28px] shadow-sm border border-[#e0e3e7] overflow-hidden flex flex-col min-h-[600px] h-[85vh]">
        
        {/* Progress Header */}
        <div className="px-8 pt-8 pb-4 flex-none">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-2xl font-bold text-[#1a1c1e] tracking-tight">{STEPS[currentStep - 1].title}</h2>
              <p className="text-[#475467] mt-1 text-sm md:text-base">{STEPS[currentStep - 1].subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-[#0056b3] bg-blue-50 px-3 py-1.5 rounded-full">
                    Step {currentStep}/{STEPS.length}
                </span>
            </div>
          </div>
          {/* Progress Bar */}
          <div className="h-1 w-full bg-slate-100 rounded-full overflow-hidden">
            <motion.div 
              className="h-full bg-[#0056b3]"
              initial={{ width: 0 }}
              animate={{ width: `${(currentStep / STEPS.length) * 100}%` }}
              transition={{ duration: 0.4, ease: "easeInOut" }}
            />
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto custom-scrollbar px-8 py-4">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentStep}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.3 }}
              className="space-y-8 pb-8"
            >
              {/* Step 1: Brand Identity */}
              {currentStep === 1 && (
                <div className="space-y-8">
                  <InputGroup label="브랜드 이름">
                    <input 
                      type="text" 
                      placeholder="브랜드 명을 입력해주세요"
                      value={formData.brandName}
                      onChange={(e) => setFormData({...formData, brandName: e.target.value})}
                      className="w-full h-14 px-4 rounded-[16px] bg-[#F0F4F8] border-none text-[#1a1c1e] placeholder:text-slate-400 focus:ring-2 focus:ring-[#0056b3] focus:bg-white transition-all outline-none"
                    />
                  </InputGroup>

                  <InputGroup label="핵심 키워드" subLabel="(중복 선택 가능)">
                    <div className="flex flex-wrap gap-2">
                      {KEYWORDS.map(keyword => (
                        <FilterChip 
                          key={keyword} 
                          label={keyword} 
                          selected={formData.keywords.includes(keyword)}
                          onClick={() => toggleSelection('keywords', keyword)}
                        />
                      ))}
                    </div>
                  </InputGroup>

                  <InputGroup label="주력 카테고리" subLabel="(중복 선택 가능)">
                    <div className="flex flex-wrap gap-2">
                      {CATEGORIES.map(cat => (
                        <FilterChip 
                          key={cat} 
                          label={cat} 
                          selected={formData.category.includes(cat)}
                          onClick={() => toggleSelection('category', cat)}
                        />
                      ))}
                    </div>
                  </InputGroup>
                  
                  <InputGroup label="타겟 고객의 고민" subLabel="(중복 선택 가능)">
                    <div className="flex flex-wrap gap-2">
                      {TARGET_ISSUES.map(issue => (
                        <FilterChip 
                          key={issue} 
                          label={issue} 
                          selected={formData.targetIssues.includes(issue)}
                          onClick={() => toggleSelection('targetIssues', issue)}
                        />
                      ))}
                    </div>
                  </InputGroup>

                  <InputGroup label="주 타겟 연령대">
                    <div className="relative">
                        <select 
                            value={formData.targetAudience}
                            onChange={(e) => setFormData({...formData, targetAudience: e.target.value})}
                            className="w-full h-14 px-4 rounded-[16px] bg-[#F0F4F8] border-none text-[#1a1c1e] focus:ring-2 focus:ring-[#0056b3] focus:bg-white transition-all outline-none appearance-none"
                        >
                            <option value="">연령대를 선택해주세요</option>
                            <option value="1020">10대 ~ 20대 초반 (잘파세대)</option>
                            <option value="2030">20대 중반 ~ 30대 (밀레니얼)</option>
                            <option value="3040">30대 ~ 40대 (영포티)</option>
                            <option value="5060">50대 이상 (액티브 시니어)</option>
                        </select>
                        <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={20} />
                    </div>
                  </InputGroup>
                </div>
              )}

              {/* Step 2: Marketing Info & Connect */}
              {currentStep === 2 && (
                <div className="space-y-8">
                  {/* SNS Section */}
                  <div className="bg-[#f0f9ff] p-6 rounded-[24px] border border-blue-100/50">
                    <div className="flex items-center gap-2 mb-4">
                        <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-[#E1306C] shadow-sm">
                            <Instagram size={20} />
                        </div>
                        <h3 className="text-lg font-bold text-[#1a1c1e]">SNS 계정 연동</h3>
                    </div>
                    
                    {/* Custom Input Group */}
                    <div className="flex gap-2">
                         {/* Custom Dropdown */}
                        <div className="relative w-[140px]">
                            <button 
                                onClick={() => setIsSnsDropdownOpen(!isSnsDropdownOpen)}
                                className="w-full h-14 px-3 flex items-center justify-between rounded-[16px] bg-white border border-blue-100 text-sm font-medium text-slate-700 hover:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 transition-all"
                            >
                                <div className="flex items-center gap-2">
                                    {selectedSnsType.icon}
                                    <span className="truncate">{selectedSnsType.label}</span>
                                </div>
                                <ChevronDown size={16} className={`transition-transform ${isSnsDropdownOpen ? 'rotate-180' : ''}`} />
                            </button>
                            
                            <AnimatePresence>
                                {isSnsDropdownOpen && (
                                    <motion.div 
                                        initial={{ opacity: 0, y: -10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0, y: -10 }}
                                        className="absolute top-full left-0 mt-2 w-full bg-white rounded-[16px] shadow-xl border border-slate-100 overflow-hidden z-20"
                                    >
                                        {SNS_OPTIONS.map((opt) => (
                                            <button
                                                key={opt.value}
                                                onClick={() => {
                                                    setSelectedSnsType(opt);
                                                    setIsSnsDropdownOpen(false);
                                                }}
                                                className="w-full px-4 py-3 flex items-center gap-3 text-sm text-slate-700 hover:bg-slate-50 hover:text-[#0056b3] transition-colors text-left"
                                            >
                                                {opt.icon}
                                                {opt.label}
                                            </button>
                                        ))}
                                    </motion.div>
                                )}
                            </AnimatePresence>
                        </div>

                        {/* URL Input */}
                        <div className="flex-1 relative">
                            <input 
                                type="text" 
                                placeholder="링크 입력 후 Enter"
                                value={newSnsLink}
                                onChange={(e) => setNewSnsLink(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && addSnsLink()}
                                className="w-full h-14 px-4 rounded-[16px] bg-white border border-blue-100 text-[#1a1c1e] text-sm focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 outline-none transition-all placeholder:text-slate-400"
                            />
                        </div>
                    </div>

                    {/* Added SNS List (Chips) - MOVED BELOW INPUT */}
                    {formData.snsLinks.length > 0 && (
                         <div className="flex flex-wrap gap-2 mt-3">
                             {formData.snsLinks.map((link, index) => (
                                 <motion.div 
                                    initial={{ scale: 0.8, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    key={index} 
                                    className="flex items-center gap-2 pl-3 pr-2 py-1.5 bg-white rounded-lg border border-blue-100 shadow-sm"
                                 >
                                     <span className="text-xs font-bold text-[#0056b3]">{link.type}</span>
                                     <span className="text-xs text-slate-600 max-w-[150px] truncate">{link.url}</span>
                                     <button onClick={() => removeSnsLink(index)} className="p-1 hover:bg-slate-100 rounded-full text-slate-400 hover:text-red-500 transition-colors">
                                         <X size={14} />
                                     </button>
                                 </motion.div>
                             ))}
                         </div>
                    )}
                  </div>

                  {/* Product Input Section */}
                  <div className="space-y-6">
                    <SectionHeader title="대표 제품 등록" icon={<Sparkles size={18} fill="currentColor" />} />

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                         <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-600 ml-1">제품명</label>
                            <input 
                                type="text" 
                                placeholder="제품명"
                                value={formData.productName}
                                onChange={(e) => setFormData({...formData, productName: e.target.value})}
                                className="w-full h-12 px-4 rounded-[12px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-600 ml-1">카테고리</label>
                            <input 
                                type="text" 
                                placeholder="예: 수분 크림"
                                value={formData.productCategory}
                                onChange={(e) => setFormData({...formData, productCategory: e.target.value})}
                                className="w-full h-12 px-4 rounded-[12px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all text-sm"
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-600 ml-1">제품 이미지</label>
                        <div className="border border-dashed border-slate-300 rounded-[16px] p-8 flex flex-col items-center justify-center text-center hover:bg-slate-50 hover:border-[#0056b3] transition-all cursor-pointer text-slate-400 group">
                            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center mb-2 group-hover:bg-blue-50 group-hover:text-[#0056b3] transition-colors">
                                <Camera size={20} />
                            </div>
                            <span className="text-sm font-medium">클릭하여 이미지 업로드</span>
                        </div>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                             <label className="text-xs font-bold text-slate-600 ml-1">주요 성분</label>
                            <input 
                                type="text" 
                                placeholder="예: 히알루론산"
                                value={formData.productIngredients}
                                onChange={(e) => setFormData({...formData, productIngredients: e.target.value})}
                                className="w-full h-12 px-4 rounded-[12px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all text-sm"
                            />
                        </div>
                         <div className="space-y-2">
                             <label className="text-xs font-bold text-slate-600 ml-1">타겟 고객</label>
                            <input 
                                type="text" 
                                placeholder="예: 30대 여성"
                                value={formData.productIngredients}
                                onChange={(e) => setFormData({...formData, productIngredients: e.target.value})}
                                className="w-full h-12 px-4 rounded-[12px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all text-sm"
                            />
                        </div>
                    </div>
                     <div className="space-y-2">
                         <label className="text-xs font-bold text-slate-600 ml-1">제품 특징 (USP)</label>
                         <textarea 
                            rows={3}
                            placeholder="제품의 핵심 특징을 간단히 적어주세요."
                            value={formData.productFeatures}
                            onChange={(e) => setFormData({...formData, productFeatures: e.target.value})}
                            className="w-full p-4 rounded-[16px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all resize-none text-sm"
                         />
                    </div>
                  </div>
                  
                  {/* Sales Channel */}
                   <div className="space-y-4 pt-4 border-t border-slate-100">
                        <SectionHeader title="판매 채널 등록" icon={<Store size={18} fill="currentColor" />} />

                        <div className="relative">
                            <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">
                                <LinkIcon size={18} />
                            </div>
                            <input 
                                type="text" 
                                placeholder="판매 채널 링크 입력 후 Enter (예: 스마트스토어 URL)"
                                value={newSalesChannel}
                                onChange={(e) => setNewSalesChannel(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && addSalesChannel()}
                                className="w-full h-14 pl-12 pr-4 rounded-[16px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all text-sm"
                            />
                        </div>

                        {/* Sales Channel List - MOVED BELOW INPUT */}
                        {formData.salesChannels.length > 0 && (
                            <div className="flex flex-wrap gap-2 mt-2">
                                {formData.salesChannels.map((channel, index) => (
                                    <motion.div 
                                        initial={{ scale: 0.8, opacity: 0 }}
                                        animate={{ scale: 1, opacity: 1 }}
                                        key={index} 
                                        className="flex items-center gap-2 pl-3 pr-2 py-1.5 bg-slate-50 rounded-lg border border-slate-200"
                                    >
                                        <LinkIcon size={12} className="text-slate-400"/>
                                        <span className="text-xs font-medium text-slate-700 max-w-[200px] truncate">{channel}</span>
                                        <button onClick={() => removeSalesChannel(index)} className="p-1 hover:bg-slate-200 rounded-full text-slate-400 hover:text-red-500 transition-colors">
                                            <X size={14} />
                                        </button>
                                    </motion.div>
                                ))}
                            </div>
                        )}
                   </div>
                </div>
              )}

              {/* Step 3: Role Model */}
              {currentStep === 3 && (
                <div className="space-y-8 py-10">
                   <div className="text-center space-y-3 mb-12">
                        <div className="w-20 h-20 bg-[#E3F2FD] rounded-full flex items-center justify-center mx-auto mb-6 text-[#0056b3] shadow-sm">
                            <Sparkles size={32} />
                        </div>
                        <h3 className="text-2xl font-bold text-[#1a1c1e]">롤모델 브랜드가 있나요?</h3>
                        <p className="text-[#475467]">
                            닮고 싶은 브랜드나 경쟁사를 입력해주시면<br/>
                            해당 브랜드의 마케팅 전략을 분석해 드립니다.
                        </p>
                   </div>

                   <div className="space-y-6 max-w-md mx-auto">
                        <div className="space-y-2">
                            <label className="text-sm font-bold text-slate-600 ml-1">브랜드 명</label>
                            <input 
                                type="text" 
                                placeholder="예: 탬버린즈, 아로마티카"
                                value={formData.referenceBrand}
                                onChange={(e) => setFormData({...formData, referenceBrand: e.target.value})}
                                className="w-full h-16 text-center text-lg font-bold rounded-[20px] bg-white border border-slate-200 focus:border-[#0056b3] focus:ring-4 focus:ring-[#0056b3]/10 outline-none transition-all placeholder:text-slate-300 shadow-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-bold text-slate-600 ml-1">상세 정보 (홈페이지/SNS 링크)</label>
                             <div className="relative">
                                <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">
                                    <Globe size={20} />
                                </div>
                                <input 
                                    type="text" 
                                    placeholder="https://..."
                                    value={formData.referenceBrandLink}
                                    onChange={(e) => setFormData({...formData, referenceBrandLink: e.target.value})}
                                    className="w-full h-14 pl-12 pr-4 rounded-[16px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all text-sm"
                                />
                             </div>
                        </div>
                   </div>
                </div>
              )}

              {/* Step 4: Goals */}
              {currentStep === 4 && (
                <div className="space-y-6 pb-8">
                    <p className="text-sm text-[#475467] mb-2 font-medium">가장 필요로 하는 정보를 모두 선택해주세요. (중복 가능)</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {GOALS.map((goal) => {
                            const isSelected = formData.goals.includes(goal);
                            return (
                                <motion.button
                                    key={goal}
                                    whileTap={{ scale: 0.98 }}
                                    onClick={() => toggleSelection('goals', goal)}
                                    className={`p-6 rounded-[20px] border text-left transition-all relative overflow-hidden group ${
                                        isSelected 
                                            ? 'border-[#0056b3] bg-[#f0f9ff] shadow-sm' 
                                            : 'border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <div className="flex justify-between items-start">
                                        <span className={`text-base font-bold transition-colors ${isSelected ? 'text-[#0056b3]' : 'text-[#1a1c1e]'}`}>
                                            {goal}
                                        </span>
                                        <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${
                                            isSelected ? 'bg-[#0056b3] border-[#0056b3]' : 'border-slate-200 group-hover:border-slate-300'
                                        }`}>
                                            {isSelected && <Check size={14} className="text-white" strokeWidth={3} />}
                                        </div>
                                    </div>
                                </motion.button>
                            );
                        })}
                    </div>
                    
                    {/* Custom Goal Input */}
                    <div className="mt-6 pt-6 border-t border-slate-100">
                        <label className="text-sm font-bold text-[#1a1c1e] mb-3 block flex items-center gap-2">
                            <Type size={16}/> 직접 입력
                        </label>
                        <textarea 
                            rows={3}
                            placeholder="그 외에 궁금하거나 해결하고 싶은 고민�� 있다면 자유롭게 적어주세요."
                            value={formData.customGoal}
                            onChange={(e) => setFormData({...formData, customGoal: e.target.value})}
                            className="w-full p-4 rounded-[20px] bg-[#F0F4F8] border-none focus:ring-2 focus:ring-[#0056b3] focus:bg-white outline-none transition-all resize-none"
                        />
                    </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Footer Navigation */}
        <div className="p-8 border-t border-slate-100 bg-white flex justify-between items-center z-10 flex-none">
          <button 
            onClick={handlePrev}
            disabled={currentStep === 1}
            className={`flex items-center gap-2 px-6 py-3 rounded-full font-bold transition-all text-sm ${
              currentStep === 1 
                ? 'text-slate-300 cursor-not-allowed' 
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <ChevronLeft size={18} />
            이전
          </button>
          
          <button 
            onClick={handleNext}
            className="flex items-center gap-2 px-10 py-3.5 bg-[#0056b3] hover:bg-[#004494] text-white rounded-full font-bold shadow-lg shadow-blue-200 transition-all active:scale-95 text-sm"
          >
            {currentStep === STEPS.length ? '분석 시작하기' : '다음'}
            {currentStep !== STEPS.length && <ChevronRight size={18} />}
          </button>
        </div>
      </div>
    </div>
  );
}

// Sub Components for cleaner cleaner layout
function InputGroup({ label, subLabel, children }: { label: string, subLabel?: string, children: React.ReactNode }) {
    return (
        <div className="space-y-3">
            <label className="text-sm font-bold text-[#1a1c1e] ml-1">
                {label} {subLabel && <span className="text-xs text-slate-400 font-normal">{subLabel}</span>}
            </label>
            {children}
        </div>
    );
}

function SectionHeader({ title, icon }: { title: string, icon: React.ReactNode }) {
    return (
        <div className="flex items-center gap-2 mb-2 pb-2 border-b border-slate-100">
            <div className="w-8 h-8 rounded-full bg-[#0056b3] flex items-center justify-center text-white shadow-sm">
                {icon}
            </div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">{title}</h3>
        </div>
    );
}

// Utility Component: Filter Chip (MD3 Style)
function FilterChip({ label, selected, onClick }: { label: string, selected: boolean, onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`px-5 py-2.5 rounded-[12px] text-sm font-bold transition-all border ${
        selected 
          ? 'bg-[#E3F2FD] text-[#0056b3] border-[#E3F2FD]' 
          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
      }`}
    >
      {label}
    </button>
  );
}
