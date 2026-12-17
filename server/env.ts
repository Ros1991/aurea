// Carrega o arquivo .env no desenvolvimento. Em produção (Railway) as variáveis já vêm do ambiente.
try {
  process.loadEnvFile('.env');
} catch {
  // Sem arquivo .env: segue com as variáveis do ambiente.
}
