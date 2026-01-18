export function buildCollectorEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };

  const naverId = env.NAVER_CLIENT_ID || env.NAVER_SEARCH_CLIENT_ID || env.NAVER_DATALAB_CLIENT_ID || env.COSRADAR_NAVER_CLIENTID;
  const naverSecret = env.NAVER_CLIENT_SECRET || env.NAVER_SEARCH_CLIENT_SECRET || env.NAVER_DATALAB_CLIENT_SECRET || env.COSRADAR_NAVER_CLIENTSECRET;

  if (naverId) {
    env.NAVER_CLIENT_ID = env.NAVER_CLIENT_ID || naverId;
    env.NAVER_SEARCH_CLIENT_ID = env.NAVER_SEARCH_CLIENT_ID || naverId;
    env.NAVER_DATALAB_CLIENT_ID = env.NAVER_DATALAB_CLIENT_ID || naverId;
  }
  if (naverSecret) {
    env.NAVER_CLIENT_SECRET = env.NAVER_CLIENT_SECRET || naverSecret;
    env.NAVER_SEARCH_CLIENT_SECRET = env.NAVER_SEARCH_CLIENT_SECRET || naverSecret;
    env.NAVER_DATALAB_CLIENT_SECRET = env.NAVER_DATALAB_CLIENT_SECRET || naverSecret;
  }

  // Google CSE
  const googleCseKey = env.GOOGLE_CSE_API_KEY || env.GOOGLE_API_KEY || env.COSRADAR_GOOGLE_CSE_APIKEY;
  const googleKgKey = env.GOOGLE_KG_API_KEY || env.COSRADAR_GOOGLE_KG_APIKEY;
  const googleKey = googleCseKey || googleKgKey;
  if (googleKey) {
    env.GOOGLE_CSE_API_KEY = env.GOOGLE_CSE_API_KEY || googleKey;
    env.GOOGLE_API_KEY = env.GOOGLE_API_KEY || googleKey;
    env.GOOGLE_KG_API_KEY = env.GOOGLE_KG_API_KEY || googleKgKey || googleKey;
  }

  const cx = env.GOOGLE_CSE_CX || env.CSE_CX || env.COSRADAR_GOOGLE_CSE_CX;
  if (cx) {
    env.GOOGLE_CSE_CX = env.GOOGLE_CSE_CX || cx;
    env.CSE_CX = env.CSE_CX || cx;
  }

  // YouTube
  const ytKey = env.YT_API_KEY || env.COSRADAR_YOUTUBE_APIKEY;
  if (ytKey) {
    env.YT_API_KEY = env.YT_API_KEY || ytKey;
  }

  return env;
}
