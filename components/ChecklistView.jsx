import { useMemo, useState } from 'react'
import {
  archiveChecklistTask,
  createChecklistTask,
  deleteChecklistTask,
  getActiveChecklistTasks,
  getArchivedChecklistTasks,
  requestChecklistNotifications,
  toggleChecklistTask,
  updateChecklistDates,
} from '../checklistService.js'

function toDateTimeInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const offset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function formatDate(value, locale, t) {
  if (!value) return t('Sin definir')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t('Fecha inválida')
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

export default function ChecklistView({ tasks, setTasks, t, locale }) {
  const [title, setTitle] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [error, setError] = useState('')
  const [editingDatesId, setEditingDatesId] = useState(null)
  const [editingStartDate, setEditingStartDate] = useState('')
  const [editingEndDate, setEditingEndDate] = useState('')
  const activeTasks = useMemo(() => getActiveChecklistTasks(tasks), [tasks])
  const archivedTasks = useMemo(() => getArchivedChecklistTasks(tasks), [tasks])
  const addTask = (event) => {
    event.preventDefault()
    try {
      const task = createChecklistTask({ title, startDate, endDate })
      setTasks((current) => [...current, task])
      setTitle(''); setStartDate(''); setEndDate(''); setError('')
    } catch (addError) {
      setError(addError.message)
    }
  }

  const updateTasks = (updater, id) => {
    setTasks((current) => updater(current, id))
  }

  const startEditingDates = (task) => {
    setEditingDatesId(task.id)
    setEditingStartDate(toDateTimeInput(task.startDate))
    setEditingEndDate(toDateTimeInput(task.endDate))
    setError('')
  }

  const saveTaskDates = (taskId) => {
    try {
      setTasks((current) => updateChecklistDates(current, taskId, editingStartDate, editingEndDate))
      setEditingDatesId(null)
      setError('')
    } catch (updateError) {
      setError(updateError.message)
    }
  }

  return <section className="feature-view maintenance-view checklist-view">
    <div className="feature-heading">
      <div><p className="eyebrow">{t('INSPECCIÓN PREVIA AL VIAJE')}</p><h1>{t('Mantenimiento')}</h1></div>
      <span className="task-count">{t('{count} pendientes', { count: activeTasks.filter((task) => !task.isCompleted).length })}</span>
    </div>

    <form className="checklist-form" onSubmit={addTask}>
      <label className="checklist-field checklist-title-field"><span>{t('Inspección')}</span><input aria-label={t('Nueva tarea')} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('Ej. Revisar cinturones y extintor')} /></label>
      <label className="checklist-field"><span>{t('Inicio')}</span><input aria-label={t('Fecha y hora de inicio')} type="datetime-local" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label>
      <label className="checklist-field"><span>{t('Límite')}</span><input aria-label={t('Fecha y hora límite')} type="datetime-local" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
      <button className="checklist-add-button" type="submit" disabled={!title.trim()}>{t('Añadir tarea')} <span aria-hidden="true">+</span></button>
    </form>
    {error && <p className="checklist-error" role="alert">{t(error)}</p>}

    <div className="checklist-toolbar">
      <div className="checklist-tabs" aria-label={t('Mostrar tareas')}>
        <button type="button" className={!showArchived ? 'is-active' : ''} onClick={() => setShowArchived(false)}>{t('Pendientes / activas')} <span>{activeTasks.length}</span></button>
        <button type="button" className={showArchived ? 'is-active' : ''} onClick={() => setShowArchived(true)}>{t('Historial archivado')} <span>{archivedTasks.length}</span></button>
      </div>
      <button className="notification-button" type="button" onClick={async () => {
        const permission = await requestChecklistNotifications()
        setError(permission === 'granted' ? '' : permission === 'denied' ? 'Las notificaciones están bloqueadas en el navegador.' : 'Este navegador no admite notificaciones locales.')
      }}>{t('Activar recordatorios')}</button>
    </div>

    {showArchived ? <div className="checklist-items">
      {archivedTasks.map((task) => <article className="checklist-item" key={task.id}>
        <div className="checklist-item-content"><strong>{t(task.title)}</strong><div className="checklist-dates"><span><b>{t('Inicio')}:</b> {formatDate(task.startDate, locale, t)}</span><span><b>{t('Límite')}:</b> {formatDate(task.endDate, locale, t)}</span></div></div>
        <div className="checklist-actions"><button type="button" onClick={() => updateTasks(archiveChecklistTask, task.id)}>{t('Restaurar')}</button><button className="checklist-delete" type="button" onClick={() => updateTasks(deleteChecklistTask, task.id)}>{t('Eliminar')}</button></div>
      </article>)}
      {!archivedTasks.length && <div className="checklist-empty"><strong>{t('No hay tareas archivadas')}</strong><span>{t('Las tareas archivadas aparecerán aquí.')}</span></div>}
    </div> : <div className="checklist-items">
      {activeTasks.map((task) => <article className={`checklist-item${task.isCompleted ? ' is-completed' : ''}`} key={task.id}>
        <button className="checklist-complete" type="button" aria-label={t(task.isCompleted ? 'Reabrir {title}' : 'Completar {title}', { title: t(task.title) })} aria-pressed={task.isCompleted} onClick={() => updateTasks(toggleChecklistTask, task.id)}><span aria-hidden="true">{task.isCompleted ? '✓' : ''}</span></button>
        <div className="checklist-item-content">
          <strong>{t(task.title)}</strong>
          {editingDatesId === task.id ? <div className="checklist-date-editor">
            <label>{t('Inicio')}<input type="datetime-local" value={editingStartDate} onChange={(event) => setEditingStartDate(event.target.value)} /></label>
            <label>{t('Límite')}<input type="datetime-local" value={editingEndDate} onChange={(event) => setEditingEndDate(event.target.value)} /></label>
            <div><button type="button" onClick={() => saveTaskDates(task.id)}>{t('Guardar fechas')}</button><button type="button" onClick={() => { setEditingDatesId(null); setError('') }}>{t('Cancelar')}</button></div>
          </div> : <div className="checklist-dates"><span><b>{t('Inicio')}:</b> {formatDate(task.startDate, locale, t)}</span><span><b>{t('Límite')}:</b> {formatDate(task.endDate, locale, t)}</span></div>}
        </div>
        <div className="checklist-actions">
          <button type="button" onClick={() => startEditingDates(task)}>{t('Editar fechas')}</button>
          <button type="button" onClick={() => updateTasks(archiveChecklistTask, task.id)}>{t('Archivar')}</button>
          <button className="checklist-delete" type="button" onClick={() => updateTasks(deleteChecklistTask, task.id)}>{t('Eliminar')}</button>
        </div>
      </article>)}
      {!activeTasks.length && <div className="checklist-empty"><strong>{t('No hay tareas activas')}</strong><span>{t('Añade una inspección para comenzar.')}</span></div>}
    </div>}
  </section>
}
