import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import multer from "multer";
import { env } from "./config/env";
import { nfeRoutes } from "./routes/nfeRoutes";
import { contaRoutes } from "./routes/contaRoutes";
import { pessoaRoutes } from "./routes/pessoaRoutes";
import { classificacaoRoutes } from "./routes/classificacaoRoutes";
import { ragRoutes } from "./routes/ragRoutes";

const app = express();

app.use(
  cors({
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-gemini-api-key", "x-gemini-model"],
  })
);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "ok",
    service: "agrocontas-backend",
    timestamp: new Date().toISOString(),
    geminiModel: env.GEMINI_MODEL,
    hasApiKey: Boolean(env.GEMINI_API_KEY),
  });
});

app.use("/api/nfe", nfeRoutes);
app.use("/api/contas", contaRoutes);
app.use("/api/pessoas", pessoaRoutes);
app.use("/api/classificacoes", classificacaoRoutes);
app.use("/api/rag", ragRoutes);

app.post("/api/login", async (req: Request, res: Response) => {
  try {
    const { usuario, senha } = req.body || {};
    if (typeof usuario !== "string" || typeof senha !== "string") {
      res.status(400).json({ success: false, error: "Usuário e senha são obrigatórios." });
      return;
    }

    const { getDb } = await import("./db/connection");
    const db = getDb();
    const user = await db.first<{ id_usuario: number; senha: string }>(
      "SELECT id_usuario, senha FROM usuario WHERE (usuario = ? OR email = ?) AND status = 'ATIVO'",
      [usuario.trim(), usuario.trim()]
    );

    if (!user || user.senha !== senha) {
      res.status(401).json({ success: false, error: "Usuário ou senha incorretos." });
      return;
    }

    res.cookie("sessao", "local-session", { httpOnly: true, path: "/" });
    res.json({ success: true, message: "Login realizado com sucesso." });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message || "Erro no servidor de autenticação." });
  }
});

app.get("/api/sessao", (_req: Request, res: Response) => {
  res.json({ success: true, data: { autenticado: true } });
});

app.delete("/api/login", (_req: Request, res: Response) => {
  res.clearCookie("sessao");
  res.json({ success: true });
});


app.use(
  (err: Error, _req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({
          success: false,
          error: "O arquivo PDF excede o tamanho máximo permitido de 15MB.",
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: `Erro no upload do arquivo: ${err.message}`,
      });
      return;
    }

    if (err.message.includes("Apenas arquivos PDF são permitidos")) {
      res.status(400).json({
        success: false,
        error: err.message,
      });
      return;
    }

    res.status(500).json({
      success: false,
      error: "Ocorreu um erro interno no servidor.",
    });
  }
);

export { app };
