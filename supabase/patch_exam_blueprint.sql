-- ============================================================================
-- PATCH KISI-KISI / BLUEPRINT ACAK PER FOLDER (exams.blueprint_kelompok)
-- Jalankan skrip ini di Supabase Dashboard -> SQL Editor -> New Query
--
-- Prasyarat:
-- 1. supabase/patch_question_grouping.sql sudah dijalankan (kolom questions.kelompok)
-- 2. supabase/patch_exam_anticheat.sql sudah dijalankan (kolom anti-curang)
--
-- Fitur:
-- 1. Menambahkan kolom exams.blueprint_kelompok jsonb
--    Format contoh: [{"kelompok": "Bab 1 - Jaringan", "jumlah": 10}, {"kelompok": "Bab 2 - Routing", "jumlah": 10}]
-- 2. Memperbarui start_or_resume_exam agar mengambil soal acak sesuai kuota tiap folder
--    (dengan tetap mempertahankan seluruh proteksi single-session, remedial, dan anti-curang).
-- 3. Memperbarui get_exam_preview agar pratinjau guru juga mengikuti blueprint per folder.
-- ============================================================================

alter table public.exams
  add column if not exists blueprint_kelompok jsonb;

comment on column public.exams.blueprint_kelompok is
  'Daftar kuota soal acak per folder kelompok, misal [{"kelompok":"Bab 1","jumlah":10}]';

create or replace function public.start_or_resume_exam(
  p_exam_id bigint,
  p_token text default null,
  p_session_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_exam public.exams%rowtype;
  v_schedule public.exam_schedules%rowtype;
  v_override public.exam_overrides%rowtype;
  v_attempt public.attempts%rowtype;
  v_has_attempt boolean := false;
  v_need_new_attempt boolean := false;
  v_next_ke int := 1;
  v_is_remedial boolean := false;
  v_effective_mulai timestamptz;
  v_effective_selesai timestamptz;
  v_effective_durasi int;
  v_deadline timestamptz;
  v_q_order jsonb := '[]'::jsonb;
  v_q_rec record;
  v_opt_order jsonb;
  v_right_order jsonb;
  v_questions_payload jsonb := '[]'::jsonb;
  v_answers_payload jsonb := '{}'::jsonb;
  v_item jsonb;
  v_q public.questions%rowtype;
  v_opts jsonb;
  v_left_items jsonb;
  v_ans record;
  v_mapel text;
  v_has_blueprint boolean := false;
begin
  select * into v_profile from public.profiles where id = auth.uid();
  if not found or v_profile.role <> 'siswa' then
    raise exception 'Akses khusus siswa';
  end if;
  if not v_profile.aktif then
    raise exception 'Akun Anda tidak aktif';
  end if;
  if v_profile.is_blocked then
    raise exception 'Akun Anda sedang diblokir oleh pengawas. Hubungi pengawas ujian.';
  end if;
  if v_profile.active_session_id is null or p_session_id is null or v_profile.active_session_id <> p_session_id then
    raise exception 'SESSION_CONFLICT: Sesi login Anda tidak valid atau telah direset pengawas. Silakan login ulang.';
  end if;

  select * into v_exam from public.exams where id = p_exam_id;
  if not found then
    raise exception 'Ujian tidak ditemukan';
  end if;
  select nama into v_mapel from public.subjects where id = v_exam.subject_id;

  select * into v_schedule
  from public.exam_schedules
  where exam_id = p_exam_id and kelas_id = v_profile.kelas_id
  order by mulai desc
  limit 1;

  select * into v_override
  from public.exam_overrides
  where exam_id = p_exam_id and student_id = v_profile.id;

  if v_schedule.id is null and v_override.id is null then
    raise exception 'Ujian ini tidak dijadwalkan untuk kelas Anda';
  end if;

  v_effective_mulai := coalesce(v_override.mulai, v_schedule.mulai);
  v_effective_selesai := coalesce(v_override.selesai, v_schedule.selesai);
  v_effective_durasi := coalesce(v_override.durasi, v_exam.durasi);

  select * into v_attempt
  from public.attempts
  where exam_id = p_exam_id and student_id = v_profile.id
  order by attempt_ke desc
  limit 1;

  v_has_attempt := found;

  if not v_has_attempt then
    v_need_new_attempt := true;
    v_next_ke := 1;
    v_is_remedial := false;
  elsif v_attempt.status = 'mengerjakan' then
    v_need_new_attempt := false;
    update public.attempts set last_active_at = now() where id = v_attempt.id;
  elsif coalesce(v_override.allow_remedial, false) = true and coalesce(v_override.remedial_ke, 1) > v_attempt.attempt_ke then
    v_need_new_attempt := true;
    v_next_ke := v_override.remedial_ke;
    v_is_remedial := true;
  else
    raise exception 'Ujian sudah selesai dikumpulkan.';
  end if;

  if v_need_new_attempt then
    if now() < v_effective_mulai then
      raise exception 'Ujian belum dimulai. Jadwal mulai: %', to_char(v_effective_mulai at time zone 'Asia/Makassar', 'DD Mon YYYY HH24:MI');
    end if;
    if now() > v_effective_selesai then
      raise exception 'Waktu jadwal ujian sudah berakhir.';
    end if;
    if upper(trim(coalesce(p_token, ''))) <> upper(trim(v_exam.token)) then
      raise exception 'Token ujian salah. Periksa kembali token dari pengawas.';
    end if;

    v_has_blueprint := (
      v_exam.blueprint_kelompok is not null
      and jsonb_typeof(v_exam.blueprint_kelompok) = 'array'
      and jsonb_array_length(v_exam.blueprint_kelompok) > 0
    );

    if v_has_blueprint then
      for v_q_rec in
        with bp as (
          select
            ord::int as bp_idx,
            coalesce(nullif(trim(elem->>'kelompok'), ''), 'Umum') as grp,
            greatest(0, coalesce((elem->>'jumlah')::int, 0)) as qty
          from jsonb_array_elements(v_exam.blueprint_kelompok) with ordinality as t(elem, ord)
        ),
        sampled as (
          select bp.bp_idx, picked.id, picked.tipe, picked.rnd
          from bp
          cross join lateral (
            select q.id, q.tipe, random() as rnd
            from public.questions q
            where q.subject_id = v_exam.subject_id
              and coalesce(nullif(trim(q.kelompok), ''), 'Umum') = bp.grp
            order by random()
            limit bp.qty
          ) picked
          where bp.qty > 0
        )
        select id, tipe
        from sampled
        order by case when v_exam.acak_soal then random() else (bp_idx * 1000000 + rnd) end
      loop
        if v_q_rec.tipe = 'pg' then
          select coalesce(jsonb_agg(id order by case when v_exam.acak_opsi then random() else urutan::double precision end), '[]'::jsonb)
          into v_opt_order
          from public.question_options where question_id = v_q_rec.id;
          v_right_order := '[]'::jsonb;
        elsif v_q_rec.tipe = 'jodoh' then
          select coalesce(jsonb_agg(id order by case when v_exam.acak_opsi then random() else urutan::double precision end), '[]'::jsonb)
          into v_opt_order
          from public.question_options where question_id = v_q_rec.id;
          select coalesce(jsonb_agg(pasangan order by random()), '[]'::jsonb)
          into v_right_order
          from public.question_options where question_id = v_q_rec.id;
        else
          v_opt_order := '[]'::jsonb;
          v_right_order := '[]'::jsonb;
        end if;

        v_q_order := v_q_order || jsonb_build_object(
          'question_id', v_q_rec.id,
          'option_order', v_opt_order,
          'right_order', v_right_order
        );
      end loop;
    elsif v_exam.jumlah_soal_acak is not null and v_exam.jumlah_soal_acak > 0 then
      for v_q_rec in
        select id, tipe from public.questions
        where subject_id = v_exam.subject_id
        order by random()
        limit v_exam.jumlah_soal_acak
      loop
        if v_q_rec.tipe = 'pg' then
          select coalesce(jsonb_agg(id order by case when v_exam.acak_opsi then random() else urutan::double precision end), '[]'::jsonb)
          into v_opt_order
          from public.question_options where question_id = v_q_rec.id;
          v_right_order := '[]'::jsonb;
        elsif v_q_rec.tipe = 'jodoh' then
          select coalesce(jsonb_agg(id order by case when v_exam.acak_opsi then random() else urutan::double precision end), '[]'::jsonb)
          into v_opt_order
          from public.question_options where question_id = v_q_rec.id;
          select coalesce(jsonb_agg(pasangan order by random()), '[]'::jsonb)
          into v_right_order
          from public.question_options where question_id = v_q_rec.id;
        else
          v_opt_order := '[]'::jsonb;
          v_right_order := '[]'::jsonb;
        end if;

        v_q_order := v_q_order || jsonb_build_object(
          'question_id', v_q_rec.id,
          'option_order', v_opt_order,
          'right_order', v_right_order
        );
      end loop;
    else
      for v_q_rec in
        select q.id, q.tipe, eq.urutan
        from public.exam_questions eq
        join public.questions q on q.id = eq.question_id
        where eq.exam_id = p_exam_id
        order by case when v_exam.acak_soal then random() else eq.urutan::double precision end
      loop
        if v_q_rec.tipe = 'pg' then
          select coalesce(jsonb_agg(id order by case when v_exam.acak_opsi then random() else urutan::double precision end), '[]'::jsonb)
          into v_opt_order
          from public.question_options where question_id = v_q_rec.id;
          v_right_order := '[]'::jsonb;
        elsif v_q_rec.tipe = 'jodoh' then
          select coalesce(jsonb_agg(id order by case when v_exam.acak_opsi then random() else urutan::double precision end), '[]'::jsonb)
          into v_opt_order
          from public.question_options where question_id = v_q_rec.id;
          select coalesce(jsonb_agg(pasangan order by random()), '[]'::jsonb)
          into v_right_order
          from public.question_options where question_id = v_q_rec.id;
        else
          v_opt_order := '[]'::jsonb;
          v_right_order := '[]'::jsonb;
        end if;

        v_q_order := v_q_order || jsonb_build_object(
          'question_id', v_q_rec.id,
          'option_order', v_opt_order,
          'right_order', v_right_order
        );
      end loop;
    end if;

    if jsonb_array_length(v_q_order) = 0 then
      raise exception 'Ujian ini belum memiliki soal. Hubungi guru atau admin.';
    end if;

    insert into public.attempts (exam_id, student_id, attempt_ke, is_remedial, mulai, status, question_order, last_active_at)
    values (p_exam_id, v_profile.id, v_next_ke, v_is_remedial, now(), 'mengerjakan', v_q_order, now())
    returning * into v_attempt;
  end if;

  v_deadline := least(
    v_attempt.mulai + make_interval(mins => v_effective_durasi),
    coalesce(v_effective_selesai, v_attempt.mulai + make_interval(mins => v_effective_durasi))
  ) + make_interval(mins => v_attempt.extra_minutes);

  if now() >= v_deadline then
    perform set_config('app.internal_grade', 'true', true);
    perform public.recalculate_attempt_score(v_attempt.id);
    raise exception 'TIME_EXPIRED: Waktu ujian Anda telah habis dan jawaban telah dikumpulkan otomatis.';
  end if;

  for v_item in select * from jsonb_array_elements(v_attempt.question_order)
  loop
    select * into v_q from public.questions where id = (v_item->>'question_id')::bigint;
    if not found then
      continue;
    end if;

    if v_q.tipe = 'pg' then
      select coalesce(jsonb_agg(
        jsonb_build_object('id', qo.id, 'teks', qo.teks)
        order by ord.idx
      ), '[]'::jsonb)
      into v_opts
      from jsonb_array_elements_text(v_item->'option_order') with ordinality as ord(opt_id, idx)
      join public.question_options qo on qo.id = ord.opt_id::bigint;

      v_questions_payload := v_questions_payload || jsonb_build_object(
        'id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'options', v_opts
      );

    elsif v_q.tipe = 'jodoh' then
      select coalesce(jsonb_agg(
        jsonb_build_object('id', qo.id, 'teks', qo.teks)
        order by ord.idx
      ), '[]'::jsonb)
      into v_left_items
      from jsonb_array_elements_text(v_item->'option_order') with ordinality as ord(opt_id, idx)
      join public.question_options qo on qo.id = ord.opt_id::bigint;

      v_questions_payload := v_questions_payload || jsonb_build_object(
        'id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot,
        'left_items', v_left_items, 'right_items', coalesce(v_item->'right_order', '[]'::jsonb)
      );

    else
      v_questions_payload := v_questions_payload || jsonb_build_object(
        'id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot
      );
    end if;
  end loop;

  for v_ans in select question_id, jawaban, ragu from public.answers where attempt_id = v_attempt.id
  loop
    v_answers_payload := v_answers_payload || jsonb_build_object(
      v_ans.question_id::text,
      jsonb_build_object('jawaban', v_ans.jawaban, 'ragu', v_ans.ragu)
    );
  end loop;

  return jsonb_build_object(
    'attempt_id', v_attempt.id,
    'attempt_ke', v_attempt.attempt_ke,
    'is_remedial', v_attempt.is_remedial,
    'is_locked', coalesce(v_attempt.is_locked, false),
    'locked_reason', v_attempt.locked_reason,
    'pelanggaran_count', coalesce(v_attempt.pelanggaran_count, 0),
    'maks_pelanggaran', coalesce(v_exam.maks_pelanggaran, 3),
    'student_watermark', v_profile.nama || ' • ' || v_profile.username,
    'exam', jsonb_build_object(
      'id', v_exam.id, 'judul', v_exam.judul, 'mapel', v_mapel,
      'durasi', v_effective_durasi + v_attempt.extra_minutes,
      'jenis', v_exam.jenis, 'navigasi', v_exam.navigasi, 'petunjuk', v_exam.petunjuk,
      'maks_pelanggaran', coalesce(v_exam.maks_pelanggaran, 3)
    ),
    'server_now', now(),
    'deadline', v_deadline,
    'questions', v_questions_payload,
    'answers', v_answers_payload
  );
end;
$$;

-- Perbarui juga pratinjau ujian guru agar mendukung blueprint_kelompok
create or replace function public.get_exam_preview(p_exam_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exam public.exams%rowtype;
  v_mapel text;
  v_questions jsonb := '[]'::jsonb;
  v_q record;
  v_opts jsonb;
  v_right jsonb;
  v_has_blueprint boolean := false;
begin
  if not public.is_guru_or_admin() then
    raise exception 'Akses khusus guru/admin';
  end if;

  select * into v_exam from public.exams where id = p_exam_id;
  if not found then
    raise exception 'Ujian tidak ditemukan';
  end if;
  if not public.can_access_subject(v_exam.subject_id) then
    raise exception 'Anda tidak memiliki akses ke mata pelajaran ujian ini';
  end if;
  select nama into v_mapel from public.subjects where id = v_exam.subject_id;

  v_has_blueprint := (
    v_exam.blueprint_kelompok is not null
    and jsonb_typeof(v_exam.blueprint_kelompok) = 'array'
    and jsonb_array_length(v_exam.blueprint_kelompok) > 0
  );

  if v_has_blueprint then
    for v_q in
      with bp as (
        select
          ord::int as bp_idx,
          coalesce(nullif(trim(elem->>'kelompok'), ''), 'Umum') as grp,
          greatest(0, coalesce((elem->>'jumlah')::int, 0)) as qty
        from jsonb_array_elements(v_exam.blueprint_kelompok) with ordinality as t(elem, ord)
      )
      select picked.*
      from bp
      cross join lateral (
        select q.*
        from public.questions q
        where q.subject_id = v_exam.subject_id
          and coalesce(nullif(trim(q.kelompok), ''), 'Umum') = bp.grp
        order by random()
        limit bp.qty
      ) picked
      where bp.qty > 0
    loop
      if v_q.tipe = 'pg' then
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'teks', teks) order by urutan), '[]'::jsonb)
        into v_opts from public.question_options where question_id = v_q.id;
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'options', v_opts);
      elsif v_q.tipe = 'jodoh' then
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'teks', teks) order by urutan), '[]'::jsonb)
        into v_opts from public.question_options where question_id = v_q.id;
        select coalesce(jsonb_agg(pasangan order by random()), '[]'::jsonb)
        into v_right from public.question_options where question_id = v_q.id;
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'left_items', v_opts, 'right_items', v_right);
      else
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot);
      end if;
    end loop;
  elsif v_exam.jumlah_soal_acak is not null and v_exam.jumlah_soal_acak > 0 then
    for v_q in
      select * from public.questions where subject_id = v_exam.subject_id order by random() limit v_exam.jumlah_soal_acak
    loop
      if v_q.tipe = 'pg' then
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'teks', teks) order by urutan), '[]'::jsonb)
        into v_opts from public.question_options where question_id = v_q.id;
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'options', v_opts);
      elsif v_q.tipe = 'jodoh' then
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'teks', teks) order by urutan), '[]'::jsonb)
        into v_opts from public.question_options where question_id = v_q.id;
        select coalesce(jsonb_agg(pasangan order by random()), '[]'::jsonb)
        into v_right from public.question_options where question_id = v_q.id;
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'left_items', v_opts, 'right_items', v_right);
      else
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot);
      end if;
    end loop;
  else
    for v_q in
      select q.* from public.exam_questions eq join public.questions q on q.id = eq.question_id where eq.exam_id = p_exam_id order by eq.urutan
    loop
      if v_q.tipe = 'pg' then
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'teks', teks) order by urutan), '[]'::jsonb)
        into v_opts from public.question_options where question_id = v_q.id;
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'options', v_opts);
      elsif v_q.tipe = 'jodoh' then
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'teks', teks) order by urutan), '[]'::jsonb)
        into v_opts from public.question_options where question_id = v_q.id;
        select coalesce(jsonb_agg(pasangan order by random()), '[]'::jsonb)
        into v_right from public.question_options where question_id = v_q.id;
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot, 'left_items', v_opts, 'right_items', v_right);
      else
        v_questions := v_questions || jsonb_build_object('id', v_q.id, 'tipe', v_q.tipe, 'teks', v_q.teks, 'gambar', v_q.gambar, 'bobot', v_q.bobot);
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'exam', jsonb_build_object(
      'id', v_exam.id,
      'judul', v_exam.judul,
      'mapel', v_mapel,
      'durasi', v_exam.durasi,
      'jenis', v_exam.jenis,
      'navigasi', v_exam.navigasi,
      'petunjuk', v_exam.petunjuk
    ),
    'questions', v_questions
  );
end;
$$;
