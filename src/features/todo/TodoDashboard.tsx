import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react'
import type { User } from 'firebase/auth'
import { AuthServiceError, logout } from '../auth/authService'
import {
  createList,
  ListServiceError,
  renameList,
  subscribeToLists,
  type TodoList,
} from './listService'
import {
  deleteList as requestListDeletion,
  ListDeletionServiceError,
} from './listDeletionService'
import {
  createTask,
  deleteTask,
  renameTask,
  setTaskCompleted,
  subscribeToTasksForList,
  TaskServiceError,
  type TodoTask,
} from './taskService'
import './TodoDashboard.css'

interface TodoDashboardProps {
  user: User
}

type SummaryMetric = {
  label: string
  value: string
  note: string
  tone: 'emerald' | 'cyan' | 'amber' | 'violet'
  icon: 'tasks' | 'complete' | 'pending' | 'progress'
}

interface TaskSubscriptionsState {
  ownerId: string
  byListId: Record<string, TodoTask[]>
  loadedListIds: string[]
  errorByListId: Record<string, string>
}

interface TaskStats {
  total: number
  completed: number
  pending: number
  progress: number
}

const listIndicatorTones = ['emerald', 'teal', 'cyan', 'violet'] as const

export function TodoDashboard({ user }: TodoDashboardProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [lists, setLists] = useState<TodoList[]>([])
  const [listsOwnerId, setListsOwnerId] = useState<string | null>(null)
  const [listsLoading, setListsLoading] = useState(true)
  const [listLoadError, setListLoadError] = useState<string | null>(null)
  const [listActionError, setListActionError] = useState<{
    ownerId: string
    message: string
  } | null>(null)
  const [createFormOpen, setCreateFormOpen] = useState(false)
  const [newListName, setNewListName] = useState('')
  const [creatingList, setCreatingList] = useState(false)
  const [editingListId, setEditingListId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renamingListId, setRenamingListId] = useState<string | null>(null)
  const [confirmDeleteListId, setConfirmDeleteListId] = useState<string | null>(null)
  const [deletingListId, setDeletingListId] = useState<string | null>(null)
  const [listDeletionNotice, setListDeletionNotice] = useState<{
    ownerId: string
    listId: string
    message: string
  } | null>(null)
  const [selectedListId, setSelectedListId] = useState<string | null>(null)
  const [taskSubscriptions, setTaskSubscriptions] =
    useState<TaskSubscriptionsState>({
      ownerId: '',
      byListId: {},
      loadedListIds: [],
      errorByListId: {},
    })
  const [taskSubscriptionAttempt, setTaskSubscriptionAttempt] = useState(0)
  const [taskTitle, setTaskTitle] = useState('')
  const [creatingTask, setCreatingTask] = useState(false)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [editingTaskTitle, setEditingTaskTitle] = useState('')
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null)
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null)
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null)
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null)
  const [taskActionError, setTaskActionError] = useState<{
    ownerId: string
    listId: string
    message: string
  } | null>(null)
  const accountName =
    user.displayName?.trim() || user.email?.split('@')[0] || 'Your account'
  const accountInitial = accountName.slice(0, 1).toUpperCase()
  const accountEmail = user.email || 'Signed-in account'
  const listsAreCurrent = listsOwnerId === user.uid
  const visibleLists = listsAreCurrent ? lists : []
  const visibleListLoadError = listsAreCurrent ? listLoadError : null
  const visibleListActionError =
    listActionError?.ownerId === user.uid ? listActionError.message : null
  const listIds = useMemo(
    () =>
      listsAreCurrent
        ? lists.filter((list) => list.state === 'active').map((list) => list.id)
        : [],
    [lists, listsAreCurrent],
  )
  const selectedList =
    visibleLists.find((list) => list.id === selectedListId)
    ?? visibleLists[0]
    ?? null
  const selectedListLocked =
    selectedList === null
    || selectedList.state !== 'active'
    || deletingListId === selectedList.id
  const taskSubscriptionsAreCurrent = taskSubscriptions.ownerId === user.uid
  const selectedTasks =
    selectedList && taskSubscriptionsAreCurrent
      ? taskSubscriptions.byListId[selectedList.id] ?? []
      : []
  const selectedTasksLoaded =
    selectedList !== null
    && (
      selectedList.state === 'deleting'
      || (
        taskSubscriptionsAreCurrent
        && taskSubscriptions.loadedListIds.includes(selectedList.id)
      )
    )
  const selectedTasksError =
    selectedList?.state === 'active' && taskSubscriptionsAreCurrent
      ? taskSubscriptions.errorByListId[selectedList.id] ?? null
      : null
  const selectedTasksLoading =
    selectedList?.state === 'active'
    && !selectedTasksLoaded
    && !selectedTasksError
  const hasTaskSubscriptionError =
    taskSubscriptionsAreCurrent
    && listIds.some((listId) => taskSubscriptions.errorByListId[listId])
  const taskStatsReady =
    listsAreCurrent
    && !listsLoading
    && !visibleListLoadError
    && (
      listIds.length === 0
      || (
        taskSubscriptionsAreCurrent
        && visibleLists.every((list) => list.state === 'active')
        && listIds.every(
          (listId) =>
            taskSubscriptions.loadedListIds.includes(listId)
            && !taskSubscriptions.errorByListId[listId],
        )
      )
    )
  const allTasks = visibleLists.flatMap(
    (list) =>
      list.state === 'active'
        ? taskSubscriptions.byListId[list.id] ?? []
        : [],
  )
  const totalTaskCount = allTasks.length
  const completedTaskCount = allTasks.filter((task) => task.completed).length
  const pendingTaskCount = totalTaskCount - completedTaskCount
  const productivityProgress =
    totalTaskCount === 0
      ? 0
      : Math.round((completedTaskCount / totalTaskCount) * 100)
  const summaryMetrics = getSummaryMetrics(
    taskStatsReady
      ? {
          total: totalTaskCount,
          completed: completedTaskCount,
          pending: pendingTaskCount,
          progress: productivityProgress,
        }
      : null,
  )
  const visibleTaskActionError =
    taskActionError?.ownerId === user.uid
    && taskActionError.listId === selectedList?.id
      ? taskActionError.message
      : null

  useEffect(() => {
    let active = true

    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = subscribeToLists(
        (nextLists) => {
          if (!active) {
            return
          }
          setLists(nextLists)
          setListsOwnerId(user.uid)
          setListsLoading(false)
          setListLoadError(null)
        },
        (error) => {
          if (!active) {
            return
          }
          setLists([])
          setListsOwnerId(user.uid)
          setListsLoading(false)
          setListLoadError(error.message)
        },
      )
    } catch (error) {
      queueMicrotask(() => {
        if (active) {
          setLists([])
          setListsOwnerId(user.uid)
          setListsLoading(false)
          setListLoadError(getListErrorMessage(error, 'load'))
        }
      })
    }

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [user.uid])

  useEffect(() => {
    if (
      !listsAreCurrent
      || listsLoading
      || visibleListLoadError
      || listIds.length === 0
    ) {
      return
    }

    let active = true
    const subscriptions = listIds.map((listId) => {
      try {
        return subscribeToTasksForList(
          listId,
          (tasks) => {
            if (!active) {
              return
            }

            setTaskSubscriptions((previous) => {
              const current =
                previous.ownerId === user.uid
                  ? previous
                  : {
                      ownerId: user.uid,
                      byListId: {},
                      loadedListIds: [],
                      errorByListId: {},
                    }
              const loadedListIds = new Set(current.loadedListIds)
              loadedListIds.add(listId)
              const errorByListId = { ...current.errorByListId }
              delete errorByListId[listId]

              return {
                ownerId: user.uid,
                byListId: { ...current.byListId, [listId]: tasks },
                loadedListIds: [...loadedListIds],
                errorByListId,
              }
            })
          },
          (error) => {
            if (!active) {
              return
            }

            setTaskSubscriptions((previous) => {
              const current =
                previous.ownerId === user.uid
                  ? previous
                  : {
                      ownerId: user.uid,
                      byListId: {},
                      loadedListIds: [],
                      errorByListId: {},
                    }
              const byListId = { ...current.byListId }
              delete byListId[listId]
              const loadedListIds = new Set(current.loadedListIds)
              loadedListIds.add(listId)

              return {
                ownerId: user.uid,
                byListId,
                loadedListIds: [...loadedListIds],
                errorByListId: {
                  ...current.errorByListId,
                  [listId]: error.message,
                },
              }
            })
          },
        )
      } catch (error) {
        queueMicrotask(() => {
          if (!active) {
            return
          }

          setTaskSubscriptions((previous) => ({
            ownerId: user.uid,
            byListId:
              previous.ownerId === user.uid ? previous.byListId : {},
            loadedListIds: [
              ...(previous.ownerId === user.uid
                ? previous.loadedListIds
                : []),
              listId,
            ],
            errorByListId: {
              ...(previous.ownerId === user.uid
                ? previous.errorByListId
                : {}),
              [listId]: getTaskErrorMessage(error, 'load'),
            },
          }))
        })
        return () => {}
      }
    })

    return () => {
      active = false
      subscriptions.forEach((unsubscribe) => unsubscribe())
    }
  }, [
    listsAreCurrent,
    listsLoading,
    listIds,
    user.uid,
    taskSubscriptionAttempt,
    visibleListLoadError,
  ])

  async function handleCreateList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCreatingList(true)
    setListActionError(null)

    try {
      const listId = await createList(newListName)
      setSelectedListId(listId)
      setTaskTitle('')
      setNewListName('')
      setCreateFormOpen(false)
    } catch (error) {
      setListActionError({
        ownerId: user.uid,
        message: getListErrorMessage(error),
      })
    } finally {
      setCreatingList(false)
    }
  }

  function beginCreateList() {
    setListActionError(null)
    setCreateFormOpen(true)
    setEditingListId(null)
    setRenameValue('')
  }

  function beginRenameList(list: TodoList) {
    if (list.state !== 'active') {
      return
    }

    setListActionError(null)
    setConfirmDeleteListId(null)
    setCreateFormOpen(false)
    setEditingListId(list.id)
    setRenameValue(list.name)
  }

  function beginDeleteList(list: TodoList) {
    setListActionError(null)
    setListDeletionNotice(null)
    setCreateFormOpen(false)
    setEditingListId(null)
    setRenameValue('')
    setConfirmDeleteListId(list.id)
  }

  async function handleRenameList(
    event: FormEvent<HTMLFormElement>,
    listId: string,
  ) {
    event.preventDefault()
    if (visibleLists.find((list) => list.id === listId)?.state !== 'active') {
      return
    }
    setRenamingListId(listId)
    setListActionError(null)

    try {
      await renameList(listId, renameValue)
      setEditingListId(null)
      setRenameValue('')
    } catch (error) {
      setListActionError({
        ownerId: user.uid,
        message: getListErrorMessage(error),
      })
    } finally {
      setRenamingListId(null)
    }
  }

  async function handleDeleteList(listId: string) {
    setDeletingListId(listId)
    setListActionError(null)
    setListDeletionNotice(null)

    try {
      const result = await requestListDeletion(listId)
      setConfirmDeleteListId(null)
      if (result.status === 'in-progress') {
        setListDeletionNotice({
          ownerId: user.uid,
          listId,
          message: 'Cleanup is already running. This list will disappear when it finishes.',
        })
      } else {
        setSelectedListId((current) => current === listId ? null : current)
      }
    } catch (error) {
      setListActionError({
        ownerId: user.uid,
        message:
          error instanceof ListDeletionServiceError
            ? error.message
            : 'We could not delete this list. You can safely retry.',
      })
    } finally {
      setDeletingListId(null)
    }
  }

  async function handleCreateTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedList || selectedList.state !== 'active') {
      return
    }

    setCreatingTask(true)
    setTaskActionError(null)
    try {
      await createTask(selectedList.id, taskTitle)
      setTaskTitle('')
    } catch (error) {
      setTaskActionError({
        ownerId: user.uid,
        listId: selectedList.id,
        message: getTaskErrorMessage(error, 'write'),
      })
    } finally {
      setCreatingTask(false)
    }
  }

  function retryTaskSubscriptions() {
    setTaskSubscriptions((previous) => {
      const current =
        previous.ownerId === user.uid
          ? previous
          : {
              ownerId: user.uid,
              byListId: {},
              loadedListIds: [],
              errorByListId: {},
            }
      const byListId = { ...current.byListId }
      const errorByListId = { ...current.errorByListId }
      const loadedListIds = new Set(current.loadedListIds)

      for (const listId of listIds) {
        delete byListId[listId]
        delete errorByListId[listId]
        loadedListIds.delete(listId)
      }

      return {
        ownerId: user.uid,
        byListId,
        errorByListId,
        loadedListIds: [...loadedListIds],
      }
    })
    setTaskSubscriptionAttempt((attempt) => attempt + 1)
  }

  function beginEditTask(task: TodoTask) {
    setTaskActionError(null)
    setEditingTaskId(task.id)
    setEditingTaskTitle(task.title)
    setConfirmDeleteTaskId(null)
  }

  async function handleRenameTask(
    event: FormEvent<HTMLFormElement>,
    taskId: string,
  ) {
    event.preventDefault()
    if (!selectedList || selectedList.state !== 'active') {
      return
    }

    setSavingTaskId(taskId)
    setTaskActionError(null)
    try {
      await renameTask(taskId, editingTaskTitle)
      setEditingTaskId(null)
      setEditingTaskTitle('')
    } catch (error) {
      setTaskActionError({
        ownerId: user.uid,
        listId: selectedList.id,
        message: getTaskErrorMessage(error, 'write'),
      })
    } finally {
      setSavingTaskId(null)
    }
  }

  async function handleTaskCompletion(taskId: string, completed: boolean) {
    if (!selectedList || selectedList.state !== 'active') {
      return
    }

    setUpdatingTaskId(taskId)
    setTaskActionError(null)
    try {
      await setTaskCompleted(taskId, completed)
    } catch (error) {
      setTaskActionError({
        ownerId: user.uid,
        listId: selectedList.id,
        message: getTaskErrorMessage(error, 'write'),
      })
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function handleDeleteTask(taskId: string) {
    if (!selectedList || selectedList.state !== 'active') {
      return
    }

    setDeletingTaskId(taskId)
    setTaskActionError(null)
    try {
      await deleteTask(taskId)
      setConfirmDeleteTaskId(null)
    } catch (error) {
      setTaskActionError({
        ownerId: user.uid,
        listId: selectedList.id,
        message: getTaskErrorMessage(error, 'delete'),
      })
    } finally {
      setDeletingTaskId(null)
    }
  }

  async function handleLogout() {
    setSigningOut(true)
    setLogoutError(null)

    try {
      await logout()
    } catch (error) {
      setLogoutError(
        error instanceof AuthServiceError
          ? error.message
          : 'We could not sign you out. Please try again.',
      )
      setSigningOut(false)
    }
  }

  return (
    <main className="app-shell" id="overview">
      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        id="app-sidebar"
        className={`app-sidebar${sidebarOpen ? ' app-sidebar-open' : ''}`}
        aria-label="Main navigation"
      >
        <div className="sidebar-brand">
          <span className="sidebar-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="m5 12.5 4.3 4.2L19 7" />
            </svg>
          </span>
          <span className="sidebar-brand-name">
            Team 86 <strong>ToDo</strong>
          </span>
        </div>

        <nav className="primary-navigation" aria-label="Workspace">
          <p className="sidebar-section-label">Workspace</p>
          <a className="navigation-item navigation-item-active" href="#overview" aria-current="page">
            <OverviewIcon />
            <span>Dashboard</span>
            <span className="navigation-active-marker" aria-hidden="true" />
          </a>
        </nav>

        <section className="sidebar-lists" aria-labelledby="lists-heading">
          <div className="sidebar-section-heading">
            <h2 id="lists-heading" className="sidebar-section-label">My lists</h2>
            <button
              className="sidebar-add-button"
              type="button"
              aria-label={createFormOpen ? 'Cancel list creation' : 'Create a list'}
              aria-expanded={createFormOpen}
              onClick={() => {
                if (createFormOpen) {
                  setCreateFormOpen(false)
                  setNewListName('')
                  setListActionError(null)
                } else {
                  beginCreateList()
                }
              }}
              disabled={creatingList || renamingListId !== null}
            >
              <span aria-hidden="true">{createFormOpen ? '×' : '+'}</span>
            </button>
          </div>

          {createFormOpen && (
            <form className="sidebar-list-form" onSubmit={handleCreateList}>
              <label className="visually-hidden" htmlFor="new-list-name">
                New list name
              </label>
              <input
                id="new-list-name"
                type="text"
                value={newListName}
                onChange={(event) => setNewListName(event.target.value)}
                placeholder="Name your list"
                maxLength={100}
                required
                autoFocus
                disabled={creatingList}
              />
              <div className="sidebar-list-form-actions">
                <button type="submit" disabled={creatingList}>
                  {creatingList ? 'Saving…' : 'Create list'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateFormOpen(false)
                    setNewListName('')
                    setListActionError(null)
                  }}
                  disabled={creatingList}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!listsAreCurrent || listsLoading ? (
            <div className="sidebar-list-feedback" role="status">
              <span className="sidebar-loading-spinner" aria-hidden="true" />
              Loading your lists…
            </div>
          ) : visibleListLoadError ? (
            <div className="sidebar-list-feedback sidebar-list-error" role="alert">
              {visibleListLoadError}
            </div>
          ) : visibleLists.length === 0 ? (
            <div className="sidebar-empty-state" role="status">
              <ListIcon />
              <p>No lists yet</p>
              <span>Create a list to start organizing your tasks.</span>
            </div>
          ) : (
            <div className="sidebar-list-items">
              {visibleLists.map((list, index) => (
                <div
                  className={`sidebar-list-item${selectedList?.id === list.id ? ' sidebar-list-item-active' : ''}`}
                  key={list.id}
                >
                  {editingListId === list.id ? (
                    <form
                      className="sidebar-list-rename-form"
                      onSubmit={(event) => handleRenameList(event, list.id)}
                    >
                      <label
                        className="visually-hidden"
                        htmlFor={`rename-list-${list.id}`}
                      >
                        Rename {list.name}
                      </label>
                      <input
                        id={`rename-list-${list.id}`}
                        type="text"
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        maxLength={100}
                        required
                        autoFocus
                        disabled={renamingListId !== null}
                      />
                      <button
                        type="submit"
                        aria-label={`Save name for ${list.name}`}
                        disabled={renamingListId !== null}
                      >
                        {renamingListId === list.id ? '…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Cancel renaming ${list.name}`}
                        onClick={() => {
                          setEditingListId(null)
                          setRenameValue('')
                          setListActionError(null)
                        }}
                        disabled={renamingListId !== null}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        className="sidebar-list-select-button"
                        type="button"
                        aria-current={selectedList?.id === list.id ? 'page' : undefined}
                        onClick={() => {
                          setSelectedListId(list.id)
                          setSidebarOpen(false)
                          setTaskTitle('')
                          setEditingTaskId(null)
                          setConfirmDeleteTaskId(null)
                          setTaskActionError(null)
                        }}
                      >
                        <span
                          className={`list-indicator list-indicator-${listIndicatorTones[index % listIndicatorTones.length]}`}
                          aria-hidden="true"
                        />
                        <span className="sidebar-list-name" title={list.name}>
                          {list.name}
                        </span>
                        <span
                          className="sidebar-list-item-count"
                          aria-label={
                            list.state === 'deleting'
                              ? 'List cleanup in progress'
                              : taskSubscriptionsAreCurrent
                            && taskSubscriptions.loadedListIds.includes(list.id)
                            && !taskSubscriptions.errorByListId[list.id]
                              ? `${(taskSubscriptions.byListId[list.id] ?? []).filter((task) => !task.completed).length} unfinished tasks`
                              : 'Unfinished task count unavailable'
                          }
                          title={
                            list.state === 'deleting'
                              ? 'List cleanup in progress'
                              : taskSubscriptions.errorByListId[list.id]
                              ?? 'Unfinished tasks'
                          }
                        >
                          {list.state === 'deleting'
                            ? '…'
                            : taskSubscriptionsAreCurrent
                          && taskSubscriptions.loadedListIds.includes(list.id)
                          && !taskSubscriptions.errorByListId[list.id]
                            ? (taskSubscriptions.byListId[list.id] ?? []).filter(
                                (task) => !task.completed,
                              ).length
                            : '—'}
                        </span>
                      </button>
                      <button
                        className="sidebar-list-rename-button"
                        type="button"
                        aria-label={`Rename ${list.name}`}
                        onClick={() => beginRenameList(list)}
                        disabled={
                          list.state !== 'active'
                          || deletingListId === list.id
                          || renamingListId !== null
                          || creatingList
                        }
                      >
                        <RenameIcon />
                      </button>
                      <button
                        className="sidebar-list-delete-button"
                        type="button"
                        aria-label={
                          list.state === 'deleting'
                            ? `Resume deletion of ${list.name}`
                            : `Delete ${list.name}`
                        }
                        aria-expanded={confirmDeleteListId === list.id}
                        onClick={() => beginDeleteList(list)}
                        disabled={
                          deletingListId === list.id
                          || renamingListId !== null
                          || creatingList
                        }
                      >
                        <TrashIcon />
                      </button>
                    </>
                  )}
                  {list.state === 'deleting' && (
                    <p className="sidebar-list-deleting-status" role="status">
                      {deletingListId === list.id
                        ? 'Removing tasks…'
                        : 'Cleanup pending — retry available'}
                    </p>
                  )}
                  {confirmDeleteListId === list.id && (
                    <div
                      className="sidebar-list-delete-confirmation"
                      role="group"
                      aria-label={`Confirm deletion of ${list.name}`}
                    >
                      <span>
                        {list.state === 'deleting'
                          ? `Resume cleanup for “${list.name}”?`
                          : `Delete “${list.name}” and all its tasks?`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteListId(null)}
                        disabled={deletingListId === list.id}
                      >
                        Cancel
                      </button>
                      <button
                        className="sidebar-list-delete-confirm-button"
                        type="button"
                        onClick={() => handleDeleteList(list.id)}
                        disabled={deletingListId === list.id}
                      >
                        {deletingListId === list.id
                          ? 'Deleting…'
                          : list.state === 'deleting'
                            ? 'Resume cleanup'
                            : 'Delete list'}
                      </button>
                    </div>
                  )}
                  {listDeletionNotice?.ownerId === user.uid
                    && listDeletionNotice.listId === list.id && (
                      <p className="sidebar-list-deleting-status" role="status">
                        {listDeletionNotice.message}
                      </p>
                    )}
                </div>
              ))}
            </div>
          )}

          {visibleListActionError && (
            <p className="sidebar-list-error" role="alert">
              {visibleListActionError}
            </p>
          )}
        </section>

        <div className="sidebar-bottom">
          <p className="sidebar-tip">
            A little progress each day adds up to big results.
          </p>
          <div className="sidebar-profile">
            <span className="profile-avatar profile-avatar-sidebar" aria-hidden="true">
              {accountInitial}
            </span>
            <span className="profile-copy">
              <strong>{accountName}</strong>
              <span>{accountEmail}</span>
            </span>
            <span className="profile-status-dot" title="Signed in" />
          </div>
        </div>
      </aside>

      <div className="app-main">
        <header className="dashboard-header">
          <div className="header-welcome">
            <button
              className="mobile-menu-button"
              type="button"
              aria-expanded={sidebarOpen}
              aria-controls="app-sidebar"
              aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <MenuIcon />
            </button>
            <div>
              <p className="header-eyebrow">Your personal workspace</p>
              <h1>Dashboard</h1>
              <p className="header-greeting">Welcome back, {accountName}</p>
            </div>
          </div>

          <label className="dashboard-search">
            <SearchIcon />
            <input
              type="search"
              aria-label="Search tasks (not available yet)"
              placeholder="Search tasks and lists"
              disabled
            />
            <span className="search-coming-soon">Soon</span>
          </label>

          <div className="header-account">
            <span className="profile-avatar profile-avatar-header" aria-hidden="true">
              {accountInitial}
            </span>
            <span className="header-account-name">{accountName}</span>
            <button
              className="logout-button"
              type="button"
              onClick={handleLogout}
              disabled={signingOut}
            >
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </header>

        <div className="dashboard-content">
          {import.meta.env.DEV && (
            <div
              className="emulator-notice"
              role="note"
              aria-label="Local emulator mode. Use test data, not production credentials."
            >
              <span className="emulator-notice-dot" aria-hidden="true" />
              <strong>Local emulator</strong>
              <span>Use test data only</span>
            </div>
          )}

          {logoutError && (
            <div className="dashboard-error" role="alert">
              {logoutError}
            </div>
          )}

          <section className="summary-section" aria-labelledby="summary-heading">
            <div className="section-heading-row">
              <div>
                <p className="content-eyebrow">Your momentum</p>
                <h2 id="summary-heading">A clear view of your day</h2>
              </div>
              <p className="summary-explanation">
                {taskStatsReady
                  ? 'Live totals across your lists, updated as tasks change.'
                  : hasTaskSubscriptionError
                    ? 'Some task counts are unavailable. Retry the affected list to refresh totals.'
                    : visibleLists.some((list) => list.state === 'deleting')
                      ? 'Totals will refresh when list cleanup finishes.'
                    : 'Task statistics will appear once your lists finish loading.'}
              </p>
            </div>

            <div className="summary-grid">
              {summaryMetrics.map((metric) => (
                <SummaryCard key={metric.label} metric={metric} />
              ))}
            </div>
          </section>

          <div className="dashboard-lower-grid">
            <section className="distribution-card" aria-labelledby="distribution-heading">
              <div className="panel-heading">
                <div>
                  <p className="content-eyebrow">Task insights</p>
                  <h2 id="distribution-heading">Task distribution</h2>
                </div>
                <span className="panel-status">
                  {taskStatsReady
                    ? 'Live updates'
                    : hasTaskSubscriptionError
                      ? 'Unavailable'
                      : 'Loading'}
                </span>
              </div>

              <div className="distribution-content">
                <div
                  className="distribution-ring"
                  aria-hidden="true"
                  style={{
                    background: taskStatsReady && totalTaskCount > 0
                      ? `radial-gradient(circle, #fffefa 57%, transparent 58%), conic-gradient(#10b981 0deg ${productivityProgress * 3.6}deg, #f59e0b ${productivityProgress * 3.6}deg 360deg)`
                      : 'radial-gradient(circle, #fffefa 57%, transparent 58%), conic-gradient(#d8d6ce 0deg 360deg)',
                  }}
                >
                  <div className="distribution-ring-center">
                    <strong>
                      {taskStatsReady ? totalTaskCount : '…'}
                    </strong>
                    <span>tasks</span>
                  </div>
                </div>
                <div className="distribution-legend" aria-label="Task counts">
                  <div className="distribution-legend-row">
                    <span className="distribution-dot distribution-dot-complete" />
                    <span>Completed</span>
                    <strong>{taskStatsReady ? completedTaskCount : '—'}</strong>
                  </div>
                  <div className="distribution-legend-row">
                    <span className="distribution-dot distribution-dot-pending" />
                    <span>Pending</span>
                    <strong>{taskStatsReady ? pendingTaskCount : '—'}</strong>
                  </div>
                </div>
              </div>
              <p className="distribution-note">
                {taskStatsReady
                  ? 'Totals reflect the tasks currently saved in your lists.'
                  : hasTaskSubscriptionError
                    ? 'At least one list could not be counted.'
                    : 'Insights are shown after task data finishes loading.'}
              </p>
            </section>

            <section className="tasks-section" aria-labelledby="tasks-heading">
              <div className="tasks-section-heading">
                <div>
                  <p className="content-eyebrow">Focus space</p>
                  <h2 id="tasks-heading">
                    {selectedList ? selectedList.name : 'Your tasks'}
                  </h2>
                  <p className="tasks-subtitle">
                    {selectedList
                      ? selectedTasksLoaded
                        ? `${selectedTasks.filter((task) => !task.completed).length} unfinished task${selectedTasks.filter((task) => !task.completed).length === 1 ? '' : 's'}`
                        : 'Tasks in this list'
                      : 'Choose or create a list to get started.'}
                  </p>
                </div>
              </div>

              <form className="task-composer" onSubmit={handleCreateTask}>
                <label className="visually-hidden" htmlFor="new-task-title">
                  New task title
                </label>
                <span className="composer-checkbox" aria-hidden="true">
                  <CheckIcon />
                </span>
                <input
                  id="new-task-title"
                  type="text"
                  value={taskTitle}
                  onChange={(event) => setTaskTitle(event.target.value)}
                  placeholder="What would you like to get done?"
                  maxLength={200}
                  required
                  disabled={
                    selectedListLocked
                    || creatingTask
                    || !selectedTasksLoaded
                    || selectedTasksError !== null
                  }
                />
                <button
                  className="primary-action"
                  type="submit"
                  disabled={
                    selectedListLocked
                    || creatingTask
                    || !selectedTasksLoaded
                    || selectedTasksError !== null
                    || !taskTitle.trim()
                  }
                >
                  <span aria-hidden="true">+</span>
                  {creatingTask ? 'Adding…' : 'Add task'}
                </button>
              </form>

              {visibleTaskActionError && (
                <p className="task-action-error" role="alert">
                  {visibleTaskActionError}
                </p>
              )}

              {visibleListLoadError ? (
                <div className="task-feedback task-feedback-error" role="alert">
                  Your lists could not be loaded, so tasks are unavailable.
                </div>
              ) : !listsAreCurrent || listsLoading ? (
                <div className="task-feedback" role="status">
                  <span className="sidebar-loading-spinner" aria-hidden="true" />
                  Loading your lists…
                </div>
              ) : visibleLists.length === 0 ? (
                <div className="task-empty-card" role="status">
                  <div className="empty-art" aria-hidden="true">
                    <span className="empty-art-orbit empty-art-orbit-one" />
                    <span className="empty-art-orbit empty-art-orbit-two" />
                    <span className="empty-art-spark empty-art-spark-one" />
                    <span className="empty-art-spark empty-art-spark-two" />
                    <span className="empty-art-icon">
                      <TaskIllustration />
                    </span>
                  </div>
                  <p className="empty-card-eyebrow">Start with a list</p>
                  <h3>Create your first list</h3>
                  <p className="empty-card-description">
                    Tasks belong to a list. Create one to start organizing your work.
                  </p>
                  <button
                    className="empty-card-action"
                    type="button"
                    onClick={beginCreateList}
                  >
                    Create a list
                  </button>
                </div>
              ) : selectedList?.state === 'deleting' ? (
                <div className="task-feedback task-feedback-deleting" role="status">
                  <span className="sidebar-loading-spinner" aria-hidden="true" />
                  <span>
                    {deletingListId === selectedList.id
                      ? `Removing tasks from ${selectedList.name}…`
                      : `${selectedList.name} is being cleaned up. Use “Resume deletion” in the list menu if cleanup needs another attempt.`}
                  </span>
                </div>
              ) : selectedTasksError ? (
                <div className="task-feedback task-feedback-error" role="alert">
                  <span>{selectedTasksError}</span>
                  <button
                    className="task-action-button"
                    type="button"
                    onClick={retryTaskSubscriptions}
                  >
                    Retry
                  </button>
                </div>
              ) : selectedTasksLoading ? (
                <div className="task-feedback" role="status">
                  <span className="sidebar-loading-spinner" aria-hidden="true" />
                  Loading tasks for {selectedList?.name}…
                </div>
              ) : selectedTasks.length === 0 ? (
                <div className="task-empty-card" role="status">
                  <div className="empty-art" aria-hidden="true">
                    <span className="empty-art-orbit empty-art-orbit-one" />
                    <span className="empty-art-orbit empty-art-orbit-two" />
                    <span className="empty-art-spark empty-art-spark-one" />
                    <span className="empty-art-spark empty-art-spark-two" />
                    <span className="empty-art-icon">
                      <TaskIllustration />
                    </span>
                  </div>
                  <p className="empty-card-eyebrow">A fresh start</p>
                  <h3>Your next great day starts here</h3>
                  <p className="empty-card-description">
                    Add a task above to begin building momentum in this list.
                  </p>
                  <div className="task-status-legend" aria-label="Task status indicators">
                    <span>
                      <i className="status-indicator status-indicator-pending" />
                      Pending
                    </span>
                    <span>
                      <i className="status-indicator status-indicator-complete" />
                      Completed
                    </span>
                  </div>
                </div>
              ) : (
                <ul className="task-list" aria-label={`Tasks in ${selectedList?.name}`}>
                  {selectedTasks.map((task) => {
                    const taskBusy =
                      updatingTaskId === task.id
                      || savingTaskId === task.id
                      || deletingTaskId === task.id

                    return (
                      <li
                        className={`task-item${task.completed ? ' task-item-completed' : ''}`}
                        key={task.id}
                      >
                        <label className="task-checkbox">
                          <input
                            type="checkbox"
                            checked={task.completed}
                            onChange={(event) =>
                              handleTaskCompletion(task.id, event.currentTarget.checked)
                            }
                            disabled={taskBusy || selectedListLocked}
                          />
                          <span className="task-checkbox-visual" aria-hidden="true">
                            <CheckIcon />
                          </span>
                          <span className="visually-hidden">
                            {task.completed ? 'Reopen' : 'Complete'} {task.title}
                          </span>
                        </label>

                        <div className="task-item-content">
                          {editingTaskId === task.id ? (
                            <form
                              className="task-rename-form"
                              onSubmit={(event) => handleRenameTask(event, task.id)}
                            >
                              <label
                                className="visually-hidden"
                                htmlFor={`rename-task-${task.id}`}
                              >
                                Edit task title
                              </label>
                              <input
                                id={`rename-task-${task.id}`}
                                type="text"
                                value={editingTaskTitle}
                                onChange={(event) =>
                                  setEditingTaskTitle(event.target.value)
                                }
                                maxLength={200}
                                required
                                autoFocus
                                disabled={savingTaskId === task.id}
                              />
                              <button
                                className="task-action-button task-save-button"
                                type="submit"
                                disabled={
                                  savingTaskId === task.id || !editingTaskTitle.trim()
                                }
                              >
                                {savingTaskId === task.id ? 'Saving…' : 'Save'}
                              </button>
                              <button
                                className="task-action-button"
                                type="button"
                                onClick={() => {
                                  setEditingTaskId(null)
                                  setEditingTaskTitle('')
                                  setTaskActionError(null)
                                }}
                                disabled={savingTaskId === task.id}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <>
                              <span
                                className={`task-status-label${task.completed ? ' task-status-label-complete' : ''}`}
                              >
                                {task.completed ? 'Completed' : 'In progress'}
                              </span>
                              <p className="task-item-title">{task.title}</p>
                            </>
                          )}
                        </div>

                        {editingTaskId !== task.id && (
                          <div className="task-item-actions">
                            <button
                              className="task-icon-button"
                              type="button"
                              aria-label={`Edit ${task.title}`}
                              onClick={() => beginEditTask(task)}
                              disabled={taskBusy || selectedListLocked}
                            >
                              <RenameIcon />
                            </button>
                            <button
                              className="task-icon-button task-delete-button"
                              type="button"
                              aria-label={`Delete ${task.title}`}
                              aria-expanded={confirmDeleteTaskId === task.id}
                              onClick={() => {
                                setConfirmDeleteTaskId(
                                  confirmDeleteTaskId === task.id ? null : task.id,
                                )
                                setTaskActionError(null)
                              }}
                              disabled={taskBusy || selectedListLocked}
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        )}

                        {confirmDeleteTaskId === task.id && (
                          <div
                            className="task-delete-confirmation"
                            role="group"
                            aria-label={`Confirm deletion of ${task.title}`}
                          >
                            <span>Delete this task?</span>
                            <button
                              className="task-action-button"
                              type="button"
                              onClick={() => setConfirmDeleteTaskId(null)}
                              disabled={deletingTaskId === task.id}
                            >
                              Keep task
                            </button>
                            <button
                              className="task-action-button task-confirm-delete-button"
                              type="button"
                              onClick={() => handleDeleteTask(task.id)}
                              disabled={deletingTaskId === task.id}
                            >
                              {deletingTaskId === task.id ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </main>
  )
}

function getListErrorMessage(
  error: unknown,
  action: 'load' | 'save' = 'save',
): string {
  if (error instanceof ListServiceError) {
    return error.message
  }

  return action === 'load'
    ? 'We could not load your lists. Please try again.'
    : 'We could not save your list. Please try again.'
}

function getTaskErrorMessage(
  error: unknown,
  action: 'load' | 'write' | 'delete' = 'write',
): string {
  if (error instanceof TaskServiceError) {
    return error.message
  }

  return action === 'load'
    ? 'We could not load tasks for this list. Please try again.'
    : action === 'delete'
      ? 'We could not delete that task. Please try again.'
      : 'We could not save that task. Please try again.'
}

function getSummaryMetrics(stats: TaskStats | null): SummaryMetric[] {
  return [
    {
      label: 'Total tasks',
      value: stats ? String(stats.total) : '—',
      note: stats ? 'Across your lists' : 'Loading task data',
      tone: 'emerald',
      icon: 'tasks',
    },
    {
      label: 'Completed',
      value: stats ? String(stats.completed) : '—',
      note: stats ? 'Tasks finished' : 'Loading task data',
      tone: 'cyan',
      icon: 'complete',
    },
    {
      label: 'Pending',
      value: stats ? String(stats.pending) : '—',
      note: stats ? 'Still in progress' : 'Loading task data',
      tone: 'amber',
      icon: 'pending',
    },
    {
      label: 'Productivity progress',
      value: stats ? `${stats.progress}%` : '—',
      note: stats ? 'Completed tasks' : 'Loading task data',
      tone: 'violet',
      icon: 'progress',
    },
  ]
}

function SummaryCard({ metric }: { metric: SummaryMetric }) {
  const progress = Number.parseInt(metric.value, 10) || 0

  return (
    <article className={`summary-card summary-card-${metric.tone}`}>
      <div className="summary-card-top">
        <span className="summary-icon" aria-hidden="true">
          <MetricIcon icon={metric.icon} />
        </span>
        {metric.icon === 'progress' ? (
          <span
            className="progress-ring"
            role="progressbar"
            aria-label="Productivity progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={metric.value === '—' ? undefined : progress}
            aria-valuetext={
              metric.value === '—' ? 'Task data loading' : metric.value
            }
            style={{
              background: `conic-gradient(#8b5cf6 0deg ${progress * 3.6}deg, #e4def0 ${progress * 3.6}deg 360deg)`,
            }}
          >
            <span>{metric.value}</span>
          </span>
        ) : (
          <span className="metric-source">
            {metric.value === '—' ? 'Loading' : 'Live'}
          </span>
        )}
      </div>
      <p className="summary-card-label">{metric.label}</p>
      <div className="summary-card-bottom">
        <strong>{metric.value}</strong>
        <span>{metric.note}</span>
      </div>
    </article>
  )
}

function OverviewIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
    </svg>
  )
}

function ListIcon() {
  return (
    <svg className="sidebar-empty-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 6h12M8 12h12M8 18h8" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </svg>
  )
}

function RenameIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m14 5 5 5M4 20l4.3-.9L19 8.4a2.1 2.1 0 0 0-3-3L5.3 16.1 4 20Z" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7h16M10 11v6m4-6v6M6.5 7l.8 13h9.4l.8-13M9 7V4h6v3" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4 4" />
    </svg>
  )
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m5 12.5 4.3 4.2L19 7" />
    </svg>
  )
}

function MetricIcon({ icon }: { icon: SummaryMetric['icon'] }) {
  if (icon === 'tasks') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9 5h10M9 12h10M9 19h10" />
        <circle cx="4.5" cy="5" r="1.5" />
        <circle cx="4.5" cy="12" r="1.5" />
        <circle cx="4.5" cy="19" r="1.5" />
      </svg>
    )
  }
  if (icon === 'complete') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="m8 12.2 2.6 2.6L16.5 9" />
      </svg>
    )
  }
  if (icon === 'pending') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7v5l3.2 2" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" />
      <path d="m6 6 2.1 2.1m7.8 7.8L18 18m0-12-2.1 2.1m-7.8 7.8L6 18" />
      <circle cx="12" cy="12" r="4" />
    </svg>
  )
}

function TaskIllustration() {
  return (
    <svg viewBox="0 0 72 72" fill="none" aria-hidden="true">
      <rect x="17" y="13" width="39" height="47" rx="10" />
      <path d="M28 27h17M28 37h17M28 47h10" />
      <path d="m22 27 2 2 3-4m-5 12 2 2 3-4" />
      <path d="M28 9h17" />
    </svg>
  )
}
