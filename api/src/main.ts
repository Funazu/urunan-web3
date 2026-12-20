import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();
  const port = Number(process.env.PORT ?? "3101");
  await app.listen(port);
  console.log(`Urunan API running on http://localhost:${port}`);
}

void bootstrap();
