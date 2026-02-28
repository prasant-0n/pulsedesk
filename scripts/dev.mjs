import { spawn } from 'node:child_process';
import process from 'node:process';

const services = [
  { name: 'api', args: ['run', 'dev:api'] },
  { name: 'worker', args: ['run', 'dev:worker'] },
  { name: 'web', args: ['run', 'dev:web'] },
];

const children = services.map((svc) => {
  const child = spawn('npm', svc.args, {
    stdio: ['inherit', 'pipe', 'pipe'],
    env: process.env,
  });

  const prefix = `[${svc.name}] `;
  child.stdout?.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line) process.stdout.write(`${prefix}${line}\n`);
    }
  });
  child.stderr?.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line) process.stderr.write(`${prefix}${line}\n`);
    }
  });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      process.stderr.write(`${prefix}exited with code ${code}\n`);
    }
  });
  return child;
});

function shutdown(signal) {
  for (const child of children) {
    child.kill(signal);
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
