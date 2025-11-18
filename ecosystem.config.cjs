// ecosystem.config.cjs  (Windows)
module.exports = {
  apps: [{
    name: "wa-bot",
    script: "./src/server.js",
    instances: 1,
    exec_mode: "fork",
    watch: false,
    time: true,
    out_file: "./logs/out.log",
    error_file: "./logs/error.log",
    log_date_format: "YYYY-MM-DD HH:mm:ss",
    max_memory_restart: "700M",
    min_uptime: "30s",
    kill_timeout: 5000,
    restart_delay: 3000,
    env: {
      NODE_ENV: "production",
      // Укажи путь к установленному Chrome (проверь, что он существует!)
      PUPPETEER_EXECUTABLE_PATH: "C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe"
    }
  }]
};
