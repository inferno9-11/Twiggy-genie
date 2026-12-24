import { prisma } from "@twiggy/database";
import { createApp } from "./app.js";
import { validateEnv } from "./env.js";

const env = validateEnv();
const app = createApp({ prisma, jwtSecret: env.JWT_SECRET });

app.listen(env.PORT, () => {
  console.log(`Twiggy Commerce API listening on http://localhost:${env.PORT}`);
});
