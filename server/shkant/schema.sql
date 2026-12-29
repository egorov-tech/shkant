create table shop (
  one boolean primary key default true check (one),
  version bigint not null default 1,
  first_order int
);
create table orders (
  n int primary key,
  due int not null
);
create table parts (
  id text primary key,
  order_n int not null references orders,
  stage int not null check (stage between 0 and 5),
  problem text check (problem in ('supply', 'material', 'defect', 'machine')),
  check (problem is null or stage < 5)
);
create table users (
  id int generated always as identity primary key,
  login text not null unique check (login = lower(login)),
  name text not null,
  role text not null check (role in ('worker', 'master', 'manager')),
  stage int check (stage between 0 and 4),
  password text not null,
  shared boolean not null default false, -- один пароль на цех, права мастера
  active boolean not null default true,
  check ((role = 'worker') = (stage is not null)),
  check (not shared or role = 'master')
);
-- Имена для общего входа. Своего пароля у этих людей нет
create table people (
  id int generated always as identity primary key,
  name text not null unique,
  stage int check (stage between 0 and 4), -- какой участок открыть сразу
  active boolean not null default true
);
create table sessions (
  token text primary key, -- хеш, сам ключ есть только в браузере
  user_id int not null references users on delete cascade,
  person_id int references people,
  expires timestamptz not null
);
create table login_failures (
  login text not null,
  ip text not null,
  at timestamptz not null default now()
);
create index on login_failures (at);
-- Записи не удаляются. before хранит прежние значения, чтобы отменить именно эту запись, а не весь цех
create table entries (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id int not null references users,
  person_id int references people,
  who text not null,
  kind text not null,
  text text not null,
  ids text[] not null default '{}',
  order_n int references orders,
  stage int,
  before jsonb not null,
  cancelled_at timestamptz,
  cancelled_by int references users,
  cancelled_who text
);
create index on entries using gin (ids);
