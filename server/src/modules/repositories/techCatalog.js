/**
 * Known packages → technology name + category. Used only to *label* dependencies that the
 * repository actually declares or imports (manifests, import statements); nothing is reported
 * unless it appears in the repository. Unknown packages are still listed as plain dependencies.
 *
 * Keys are lower-case package names as they appear in manifests / imports.
 */
const C = {
  FRONTEND: 'Frontend framework',
  UI: 'UI and styling',
  STATE: 'Frontend state and data fetching',
  BUILD: 'Build and tooling',
  BACKEND: 'Backend framework',
  HTTP: 'HTTP and API clients',
  DB: 'Database',
  ORM: 'ORM and database client',
  AUTH: 'Authentication and security',
  VALIDATION: 'Validation',
  AI: 'AI and machine learning',
  DATA: 'Data processing and analytics',
  CHARTS: 'Charts and visualisation',
  TEST: 'Testing',
  REALTIME: 'Realtime and messaging',
  QUEUE: 'Background jobs and queues',
  LOGGING: 'Logging and monitoring',
  INFRA: 'Deployment and infrastructure',
  DOCS: 'Documentation',
  INTEGRATION: 'External integrations',
  LANG: 'Languages and runtimes',
};
export const CATEGORIES = C;

const npm = {
  react: ['React', C.FRONTEND], 'react-dom': ['React DOM', C.FRONTEND], next: ['Next.js', C.FRONTEND], vue: ['Vue', C.FRONTEND],
  nuxt: ['Nuxt', C.FRONTEND], svelte: ['Svelte', C.FRONTEND], '@sveltejs/kit': ['SvelteKit', C.FRONTEND], '@angular/core': ['Angular', C.FRONTEND],
  'solid-js': ['SolidJS', C.FRONTEND], preact: ['Preact', C.FRONTEND], 'react-router': ['React Router', C.FRONTEND],
  'react-router-dom': ['React Router', C.FRONTEND], '@remix-run/react': ['Remix', C.FRONTEND], astro: ['Astro', C.FRONTEND],
  'react-native': ['React Native', C.FRONTEND], expo: ['Expo', C.FRONTEND], electron: ['Electron', C.FRONTEND],
  tailwindcss: ['Tailwind CSS', C.UI], '@tailwindcss/vite': ['Tailwind CSS', C.UI], bootstrap: ['Bootstrap', C.UI],
  '@mui/material': ['Material UI', C.UI], 'styled-components': ['styled-components', C.UI], '@emotion/react': ['Emotion', C.UI],
  'lucide-react': ['Lucide icons', C.UI], clsx: ['clsx', C.UI], 'framer-motion': ['Framer Motion', C.UI], sass: ['Sass', C.UI],
  '@radix-ui/react-dialog': ['Radix UI', C.UI], '@headlessui/react': ['Headless UI', C.UI], 'shadcn-ui': ['shadcn/ui', C.UI],
  'react-markdown': ['react-markdown', C.UI], 'remark-gfm': ['remark-gfm', C.UI],
  redux: ['Redux', C.STATE], '@reduxjs/toolkit': ['Redux Toolkit', C.STATE], zustand: ['Zustand', C.STATE], mobx: ['MobX', C.STATE],
  '@tanstack/react-query': ['TanStack Query', C.STATE], swr: ['SWR', C.STATE], jotai: ['Jotai', C.STATE], recoil: ['Recoil', C.STATE],
  vite: ['Vite', C.BUILD], webpack: ['webpack', C.BUILD], typescript: ['TypeScript', C.LANG], '@babel/core': ['Babel', C.BUILD],
  esbuild: ['esbuild', C.BUILD], rollup: ['Rollup', C.BUILD], parcel: ['Parcel', C.BUILD], turbo: ['Turborepo', C.BUILD],
  eslint: ['ESLint', C.BUILD], prettier: ['Prettier', C.BUILD], nodemon: ['nodemon', C.BUILD], 'ts-node': ['ts-node', C.BUILD],
  '@vitejs/plugin-react': ['Vite React plugin', C.BUILD], 'dotenv-cli': ['dotenv-cli', C.BUILD], concurrently: ['concurrently', C.BUILD],
  express: ['Express', C.BACKEND], fastify: ['Fastify', C.BACKEND], koa: ['Koa', C.BACKEND], '@nestjs/core': ['NestJS', C.BACKEND],
  hapi: ['hapi', C.BACKEND], '@hapi/hapi': ['hapi', C.BACKEND], hono: ['Hono', C.BACKEND], 'apollo-server': ['Apollo Server', C.BACKEND],
  '@apollo/server': ['Apollo Server', C.BACKEND], graphql: ['GraphQL', C.BACKEND], 'socket.io': ['Socket.IO', C.REALTIME],
  'socket.io-client': ['Socket.IO client', C.REALTIME], ws: ['ws (WebSocket)', C.REALTIME], cors: ['CORS middleware', C.BACKEND],
  helmet: ['Helmet', C.AUTH], 'cookie-parser': ['cookie-parser', C.BACKEND], 'body-parser': ['body-parser', C.BACKEND],
  multer: ['Multer (uploads)', C.BACKEND], 'express-rate-limit': ['express-rate-limit', C.AUTH], dotenv: ['dotenv', C.BUILD],
  axios: ['Axios', C.HTTP], 'node-fetch': ['node-fetch', C.HTTP], got: ['got', C.HTTP], ky: ['ky', C.HTTP], '@octokit/rest': ['Octokit', C.INTEGRATION],
  pg: ['node-postgres (pg)', C.ORM], mysql2: ['mysql2', C.ORM], mongodb: ['MongoDB driver', C.ORM], mongoose: ['Mongoose', C.ORM],
  sqlite3: ['sqlite3', C.ORM], 'better-sqlite3': ['better-sqlite3', C.ORM], redis: ['Redis client', C.DB], ioredis: ['ioredis', C.DB],
  prisma: ['Prisma CLI', C.ORM], '@prisma/client': ['Prisma', C.ORM], '@prisma/adapter-pg': ['Prisma pg adapter', C.ORM],
  sequelize: ['Sequelize', C.ORM], typeorm: ['TypeORM', C.ORM], 'drizzle-orm': ['Drizzle ORM', C.ORM], knex: ['Knex', C.ORM],
  '@supabase/supabase-js': ['Supabase', C.DB], firebase: ['Firebase', C.DB], 'firebase-admin': ['Firebase Admin', C.DB],
  pgvector: ['pgvector', C.DB],
  jsonwebtoken: ['JSON Web Tokens', C.AUTH], bcrypt: ['bcrypt', C.AUTH], bcryptjs: ['bcrypt (bcryptjs)', C.AUTH], argon2: ['Argon2', C.AUTH],
  passport: ['Passport', C.AUTH], 'next-auth': ['NextAuth', C.AUTH], '@auth/core': ['Auth.js', C.AUTH], jose: ['jose', C.AUTH],
  'express-session': ['express-session', C.AUTH], '@clerk/clerk-react': ['Clerk', C.AUTH],
  zod: ['Zod', C.VALIDATION], joi: ['Joi', C.VALIDATION], yup: ['Yup', C.VALIDATION], 'class-validator': ['class-validator', C.VALIDATION],
  'express-validator': ['express-validator', C.VALIDATION], ajv: ['Ajv', C.VALIDATION],
  '@google/genai': ['Google Gemini SDK', C.AI], '@google/generative-ai': ['Google Gemini SDK', C.AI], openai: ['OpenAI SDK', C.AI],
  '@anthropic-ai/sdk': ['Anthropic SDK', C.AI], langchain: ['LangChain', C.AI], '@langchain/core': ['LangChain', C.AI], ai: ['Vercel AI SDK', C.AI],
  '@tensorflow/tfjs': ['TensorFlow.js', C.AI], 'ml5': ['ml5.js', C.AI],
  'chart.js': ['Chart.js', C.CHARTS], 'react-chartjs-2': ['react-chartjs-2', C.CHARTS], recharts: ['Recharts', C.CHARTS], d3: ['D3', C.CHARTS],
  'plotly.js': ['Plotly', C.CHARTS], 'lightweight-charts': ['Lightweight Charts', C.CHARTS], echarts: ['ECharts', C.CHARTS],
  vitest: ['Vitest', C.TEST], jest: ['Jest', C.TEST], mocha: ['Mocha', C.TEST], chai: ['Chai', C.TEST], supertest: ['Supertest', C.TEST],
  '@testing-library/react': ['React Testing Library', C.TEST], '@testing-library/jest-dom': ['jest-dom', C.TEST], cypress: ['Cypress', C.TEST],
  '@playwright/test': ['Playwright', C.TEST], playwright: ['Playwright', C.TEST], puppeteer: ['Puppeteer', C.TEST], jsdom: ['jsdom', C.TEST],
  bullmq: ['BullMQ', C.QUEUE], bull: ['Bull', C.QUEUE], 'node-cron': ['node-cron', C.QUEUE], agenda: ['Agenda', C.QUEUE], 'p-limit': ['p-limit', C.QUEUE],
  pino: ['Pino', C.LOGGING], 'pino-http': ['pino-http', C.LOGGING], winston: ['Winston', C.LOGGING], morgan: ['morgan', C.LOGGING],
  '@sentry/node': ['Sentry', C.LOGGING], '@sentry/react': ['Sentry', C.LOGGING],
  stripe: ['Stripe', C.INTEGRATION], nodemailer: ['Nodemailer', C.INTEGRATION], twilio: ['Twilio', C.INTEGRATION], 'aws-sdk': ['AWS SDK', C.INFRA],
  ignore: ['ignore (.gitignore matching)', C.BUILD],
};

const python = {
  django: ['Django', C.BACKEND], flask: ['Flask', C.BACKEND], fastapi: ['FastAPI', C.BACKEND], starlette: ['Starlette', C.BACKEND],
  uvicorn: ['Uvicorn', C.BACKEND], gunicorn: ['Gunicorn', C.BACKEND], tornado: ['Tornado', C.BACKEND], aiohttp: ['aiohttp', C.HTTP],
  djangorestframework: ['Django REST framework', C.BACKEND], rest_framework: ['Django REST framework', C.BACKEND],
  streamlit: ['Streamlit', C.FRONTEND], gradio: ['Gradio', C.FRONTEND], dash: ['Dash', C.FRONTEND],
  requests: ['Requests', C.HTTP], httpx: ['HTTPX', C.HTTP],
  sqlalchemy: ['SQLAlchemy', C.ORM], alembic: ['Alembic', C.ORM], psycopg2: ['psycopg2', C.ORM], 'psycopg2-binary': ['psycopg2', C.ORM],
  psycopg: ['psycopg', C.ORM], asyncpg: ['asyncpg', C.ORM], pymongo: ['PyMongo', C.ORM], motor: ['Motor', C.ORM], peewee: ['Peewee', C.ORM],
  sqlmodel: ['SQLModel', C.ORM], redis: ['Redis client', C.DB], supabase: ['Supabase', C.DB], sqlite3: ['SQLite (sqlite3)', C.DB],
  pydantic: ['Pydantic', C.VALIDATION], marshmallow: ['marshmallow', C.VALIDATION],
  pandas: ['pandas', C.DATA], numpy: ['NumPy', C.DATA], scipy: ['SciPy', C.DATA], polars: ['Polars', C.DATA], openpyxl: ['openpyxl', C.DATA],
  matplotlib: ['Matplotlib', C.CHARTS], seaborn: ['seaborn', C.CHARTS], plotly: ['Plotly', C.CHARTS], altair: ['Altair', C.CHARTS],
  sklearn: ['scikit-learn', C.AI], 'scikit-learn': ['scikit-learn', C.AI], torch: ['PyTorch', C.AI], tensorflow: ['TensorFlow', C.AI],
  keras: ['Keras', C.AI], transformers: ['Hugging Face Transformers', C.AI], openai: ['OpenAI SDK', C.AI], anthropic: ['Anthropic SDK', C.AI],
  'google-generativeai': ['Google Gemini SDK', C.AI], 'google-genai': ['Google Gemini SDK', C.AI], langchain: ['LangChain', C.AI],
  xgboost: ['XGBoost', C.AI], lightgbm: ['LightGBM', C.AI], statsmodels: ['statsmodels', C.DATA],
  pytest: ['pytest', C.TEST], unittest: ['unittest', C.TEST], hypothesis: ['Hypothesis', C.TEST],
  celery: ['Celery', C.QUEUE], apscheduler: ['APScheduler', C.QUEUE], rq: ['RQ', C.QUEUE],
  jwt: ['PyJWT', C.AUTH], pyjwt: ['PyJWT', C.AUTH], passlib: ['passlib', C.AUTH], bcrypt: ['bcrypt', C.AUTH], cryptography: ['cryptography', C.AUTH],
  'python-dotenv': ['python-dotenv', C.BUILD], dotenv: ['python-dotenv', C.BUILD], loguru: ['Loguru', C.LOGGING],
  metatrader5: ['MetaTrader 5 Python API', C.INTEGRATION], ccxt: ['CCXT', C.INTEGRATION], yfinance: ['yfinance', C.INTEGRATION],
  stripe: ['Stripe', C.INTEGRATION], boto3: ['AWS SDK (boto3)', C.INFRA], docker: ['Docker SDK', C.INFRA],
};

const go = {
  'github.com/gin-gonic/gin': ['Gin', C.BACKEND], 'github.com/labstack/echo/v4': ['Echo', C.BACKEND], 'github.com/gofiber/fiber/v2': ['Fiber', C.BACKEND],
  'github.com/gorilla/mux': ['Gorilla mux', C.BACKEND], 'gorm.io/gorm': ['GORM', C.ORM], 'github.com/jackc/pgx/v5': ['pgx', C.ORM],
  'github.com/lib/pq': ['pq', C.ORM], 'github.com/golang-jwt/jwt/v5': ['golang-jwt', C.AUTH], 'github.com/stretchr/testify': ['Testify', C.TEST],
};

const php = {
  'laravel/framework': ['Laravel', C.BACKEND], 'symfony/symfony': ['Symfony', C.BACKEND], 'slim/slim': ['Slim', C.BACKEND],
  'doctrine/orm': ['Doctrine ORM', C.ORM], 'phpunit/phpunit': ['PHPUnit', C.TEST], 'guzzlehttp/guzzle': ['Guzzle', C.HTTP],
};

const java = {
  'spring-boot-starter-web': ['Spring Boot (web)', C.BACKEND], 'spring-boot-starter': ['Spring Boot', C.BACKEND],
  'spring-boot-starter-data-jpa': ['Spring Data JPA', C.ORM], 'hibernate-core': ['Hibernate', C.ORM], junit: ['JUnit', C.TEST],
  'junit-jupiter': ['JUnit 5', C.TEST], postgresql: ['PostgreSQL JDBC driver', C.ORM], lombok: ['Lombok', C.BUILD],
};

export const CATALOG = { npm, python, go, php, java };

/** Python import names differ from distribution names for a few packages. */
export const PY_IMPORT_ALIASES = {
  sklearn: 'scikit-learn', cv2: 'opencv-python', yaml: 'pyyaml', PIL: 'pillow', bs4: 'beautifulsoup4', jwt: 'pyjwt', dotenv: 'python-dotenv',
  jose: 'python-jose', multipart: 'python-multipart', dateutil: 'python-dateutil', google: 'google-genai', psycopg2: 'psycopg2-binary',
};

export function lookup(ecosystem, name) {
  const table = CATALOG[ecosystem];
  if (!table) return null;
  const key = name.toLowerCase();
  const hit = table[key] ?? (ecosystem === 'python' ? table[(PY_IMPORT_ALIASES[name] ?? '').toLowerCase()] : null);
  return hit ? { name: hit[0], category: hit[1] } : null;
}

/** Technologies identified by a file existing in the repository (not by its contents). */
export const FILE_SIGNALS = [
  { re: /(^|\/)Dockerfile(\.[\w-]+)?$|\.dockerfile$/i, name: 'Docker', category: C.INFRA },
  { re: /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/i, name: 'Docker Compose', category: C.INFRA },
  { re: /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/, name: 'GitHub Actions', category: C.INFRA },
  { re: /(^|\/)\.gitlab-ci\.ya?ml$/, name: 'GitLab CI', category: C.INFRA },
  { re: /(^|\/)vercel\.json$/, name: 'Vercel', category: C.INFRA },
  { re: /(^|\/)netlify\.toml$/, name: 'Netlify', category: C.INFRA },
  { re: /(^|\/)Procfile$/, name: 'Procfile (Heroku-style process file)', category: C.INFRA },
  { re: /(^|\/)(k8s|kubernetes)\/|(^|\/)[^/]*\.k8s\.ya?ml$/i, name: 'Kubernetes', category: C.INFRA },
  { re: /\.tf$/, name: 'Terraform', category: C.INFRA },
  { re: /(^|\/)schema\.prisma$/, name: 'Prisma schema', category: C.ORM },
  { re: /(^|\/)alembic\.ini$/, name: 'Alembic migrations', category: C.ORM },
  { re: /(^|\/)tailwind\.config\.\w+$/, name: 'Tailwind CSS', category: C.UI },
  { re: /(^|\/)vite\.config\.\w+$/, name: 'Vite', category: C.BUILD },
  { re: /(^|\/)next\.config\.\w+$/, name: 'Next.js', category: C.FRONTEND },
  { re: /(^|\/)tsconfig(\.[\w-]+)?\.json$/, name: 'TypeScript', category: C.LANG },
  { re: /(^|\/)(jest|vitest|playwright|cypress)\.config\.\w+$/, name: 'Test runner configuration', category: C.TEST },
  { re: /(^|\/)(pytest\.ini|conftest\.py)$/, name: 'pytest', category: C.TEST },
  { re: /(^|\/)\.eslintrc(\.\w+)?$|(^|\/)eslint\.config\.\w+$/, name: 'ESLint', category: C.BUILD },
  { re: /(^|\/)manage\.py$/, name: 'Django', category: C.BACKEND },
  { re: /\.mq[45h]$/i, name: 'MQL (MetaTrader Expert Advisors/scripts)', category: C.LANG },
  { re: /(^|\/)mkdocs\.ya?ml$/, name: 'MkDocs', category: C.DOCS },
];
