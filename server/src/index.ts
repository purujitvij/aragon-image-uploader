import { app } from './app.ts'
import { config } from './config.ts'

app.listen(config.PORT, () => console.log(`API on http://localhost:${config.PORT}`))
