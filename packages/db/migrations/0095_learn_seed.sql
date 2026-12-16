-- Data migration (kept apart from the schema one): the structure of the "Aprender" lessons recorded so far, without video links.
-- A lesson without a link is not shown; the manager adds the links in Parametros > Aprender. Fixed UUIDv7 ids (DATA-1).
INSERT INTO "learn_module" ("id", "track", "title", "position", "created_at") VALUES
	('019b2a00-0000-7000-8000-000000000001', 'seller', 'Comece aqui', 1, now()),
	('019b2a00-0000-7000-8000-000000000002', 'seller', 'Módulo 01 - Primeiros passos', 2, now())
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "learn_lesson" ("id", "module_id", "title", "summary", "duration_minutes", "position", "created_at") VALUES
	('019b2a00-0000-7000-8000-000000000101', '019b2a00-0000-7000-8000-000000000001', 'Comece aqui', 'Como funcionam as trilhas, os módulos e as aulas.', 1, 1, now()),
	('019b2a00-0000-7000-8000-000000000201', '019b2a00-0000-7000-8000-000000000002', 'O que é o Force', 'Os quatro lugares principais do menu e para que serve cada um.', 1, 1, now()),
	('019b2a00-0000-7000-8000-000000000202', '019b2a00-0000-7000-8000-000000000002', 'Entrar no Force', 'Como entrar pela primeira vez, com o código do servidor, usuário e senha.', 1, 2, now()),
	('019b2a00-0000-7000-8000-000000000203', '019b2a00-0000-7000-8000-000000000002', 'A tela Início', 'Como ver o resumo do seu mês em poucos segundos.', 1, 3, now()),
	('019b2a00-0000-7000-8000-000000000204', '019b2a00-0000-7000-8000-000000000002', 'Sincronizar', 'Como atualizar as informações e o que dizem as cores das setas.', 1, 4, now())
ON CONFLICT ("id") DO NOTHING;
