import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // 기본값과 같지만 명시: 테스트 파일마다 별도 프로세스(forks). process.umask(mask) 변경은 worker_threads에서는
    // 막히고, 프로세스가 나뉘어야 한 파일의 umask 변경(try/finally로 복구)이 다른 파일로 새지 않습니다.
    pool: 'forks',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
  },
})
