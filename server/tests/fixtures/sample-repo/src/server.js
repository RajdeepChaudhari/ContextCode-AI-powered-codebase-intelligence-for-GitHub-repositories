import express from 'express';
import { loginRouter } from './auth/login.js';
import { registerRouter } from './auth/register.js';

const app = express();
app.use(express.json());
app.use('/api/auth', loginRouter);
app.use('/api/auth', registerRouter);

app.listen(3000, () => {
  console.log('Listening on http://localhost:3000');
});
