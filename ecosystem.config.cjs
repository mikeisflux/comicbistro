// pm2 process definition for Comic Bistro.
//
//   pm2 start ecosystem.config.cjs       # first time
//   pm2 reload comicbistro               # after a rebuild
//   pm2 logs comicbistro                 # tail output
//   pm2 save && pm2 startup              # persist across reboots

module.exports = {
  apps: [
    {
      name: 'comicbistro',
      cwd: '/opt/comicbistro/server',
      script: 'dist/index.js',
      // Node --env-file loads /opt/comicbistro/.env (one dir up from cwd).
      node_args: ['--env-file=../.env'],
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '1G',
      time: true,
      env: { NODE_ENV: 'production' },
      out_file: '/var/log/comicbistro/out.log',
      error_file: '/var/log/comicbistro/err.log',
      merge_logs: true,
    },
  ],
};
