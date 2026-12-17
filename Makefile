.PHONY: up down test docker.up docker.down

up docker.up:
	docker compose up --build -d nginx
ifeq ($(log),yes)
	docker compose logs -f
endif

down docker.down:
	docker compose down

test:
	docker compose run --rm --build test
