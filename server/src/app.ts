import express from 'express'
import helmet from 'helmet'
import { errorHandler, HttpError } from './httpError.ts'
import { images } from './images.ts'

export const app = express()
app.use(helmet())
app.use('/api/images', images)
app.use(() => {
  throw new HttpError(404, 'NOT_FOUND', 'No such route.')
})
app.use(errorHandler)
